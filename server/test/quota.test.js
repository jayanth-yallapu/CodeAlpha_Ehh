import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  createUsageStore,
  getPeriodStart,
  HARD_MONTHLY_CHAR_BUDGET,
  QuotaExceededError,
} from '../usageStore.js';
import { translateText, TranslationError } from '../translationService.js';

const realFetch = globalThis.fetch;
const ENV_KEYS = [
  'TRANSLATION_PROVIDER',
  'AZURE_TRANSLATOR_KEY',
  'AZURE_TRANSLATOR_REGION',
  'AZURE_TRANSLATOR_ENDPOINT',
];

function useMicrosoftEnv(t) {
  const previous = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  process.env.TRANSLATION_PROVIDER = 'microsoft';
  process.env.AZURE_TRANSLATOR_KEY = 'test-key';
  process.env.AZURE_TRANSLATOR_REGION = 'test-region';
  process.env.AZURE_TRANSLATOR_ENDPOINT = 'https://azure.test';
  t.after(() => {
    for (const key of ENV_KEYS) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
}

function useMockEnv(t) {
  const previous = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  process.env.TRANSLATION_PROVIDER = 'mock';
  t.after(() => {
    for (const key of ENV_KEYS) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
}

function stubAzure(t, { delayMs = 0 } = {}) {
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    return new Response(
      JSON.stringify([
        {
          detectedLanguage: { language: 'en', score: 1 },
          translations: [{ text: 'Hola', to: 'es' }],
        },
      ]),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  return calls;
}

async function tempUsage(t, options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ehh-usage-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const filePath = path.join(dir, 'usage.json');
  return { filePath, store: createUsageStore({ filePath, ...options }) };
}

test('rejects before calling Microsoft when the request would exceed the budget', async (t) => {
  useMicrosoftEnv(t);
  const calls = stubAzure(t);
  const { store } = await tempUsage(t, { monthlyBudget: 5 });

  await assert.rejects(
    () => translateText({ text: 'hello!', source: 'en', target: 'es' }, { usageStore: store }),
    (error) => error instanceof TranslationError && error.status === 429 && error.code === 'QUOTA_EXCEEDED'
  );

  assert.equal(calls.length, 0, 'Microsoft must not be called');
  const status = await store.getStatus();
  assert.equal(status.usedCharacters, 0);
  assert.equal(status.remainingCharacters, 5);
});

test('counts input characters for every request, including repeated text', async (t) => {
  useMicrosoftEnv(t);
  const calls = stubAzure(t);
  const { store } = await tempUsage(t, { monthlyBudget: 10 });

  const input = { text: 'hello', source: 'en', target: 'es' };
  await translateText(input, { usageStore: store });
  await translateText(input, { usageStore: store });

  await assert.rejects(
    () => translateText(input, { usageStore: store }),
    (error) => error.code === 'QUOTA_EXCEEDED' && error.status === 429
  );

  assert.equal(calls.length, 2);
  const status = await store.getStatus();
  assert.equal(status.usedCharacters, 10);
  assert.equal(status.remainingCharacters, 0);
});

test('concurrent requests cannot exceed the budget', async (t) => {
  useMicrosoftEnv(t);
  const calls = stubAzure(t, { delayMs: 20 });
  const { store } = await tempUsage(t, { monthlyBudget: 10 });

  const input = { text: 'abc', source: 'en', target: 'es' };
  const results = await Promise.allSettled(
    Array.from({ length: 5 }, () => translateText(input, { usageStore: store }))
  );

  const fulfilled = results.filter((result) => result.status === 'fulfilled');
  const rejected = results.filter((result) => result.status === 'rejected');

  assert.equal(fulfilled.length, 3);
  assert.equal(rejected.length, 2);
  for (const result of rejected) {
    assert.equal(result.reason.code, 'QUOTA_EXCEEDED');
    assert.equal(result.reason.status, 429);
  }
  assert.equal(calls.length, 3);

  const status = await store.getStatus();
  assert.equal(status.usedCharacters, 9);
  assert.equal(status.remainingCharacters, 1);
});

test('usage persists across server restarts', async (t) => {
  useMicrosoftEnv(t);
  const calls = stubAzure(t);
  const { filePath, store: firstStore } = await tempUsage(t, { monthlyBudget: 10 });

  await firstStore.reserve(9);

  // A new store instance simulates a new server process with empty memory.
  const restartedStore = createUsageStore({ filePath, monthlyBudget: 10 });
  const status = await restartedStore.getStatus();
  assert.equal(status.usedCharacters, 9);
  assert.equal(status.remainingCharacters, 1);

  await assert.rejects(
    () => translateText({ text: 'ab', source: 'en', target: 'es' }, { usageStore: restartedStore }),
    (error) => error.code === 'QUOTA_EXCEEDED' && error.status === 429
  );
  assert.equal(calls.length, 0);

  const result = await translateText(
    { text: 'a', source: 'en', target: 'es' },
    { usageStore: restartedStore }
  );
  assert.equal(result.translatedText, 'Hola');
  assert.equal(calls.length, 1);
  assert.equal((await restartedStore.getStatus()).usedCharacters, 10);
});

test('resets usage when a new month starts (default reset day 1, UTC)', async (t) => {
  let current = new Date('2026-12-20T12:00:00Z');
  const { store } = await tempUsage(t, { monthlyBudget: 5, now: () => current });

  await store.reserve(5);
  await assert.rejects(() => store.reserve(1), QuotaExceededError);

  current = new Date('2027-01-01T00:00:00Z');
  const status = await store.getStatus();
  assert.equal(status.usedCharacters, 0);
  assert.equal(status.remainingCharacters, 5);
  assert.equal(status.periodStart, '2027-01-01');

  await store.reserve(5);
  assert.equal((await store.getStatus()).usedCharacters, 5);
});

test('supports a custom reset day to align with the Azure billing period', async (t) => {
  let current = new Date('2026-12-14T23:59:59Z');
  const { store } = await tempUsage(t, { monthlyBudget: 5, resetDay: 15, now: () => current });

  await store.reserve(5);
  assert.equal((await store.getStatus()).periodStart, '2026-11-15');

  current = new Date('2026-12-15T00:00:00Z');
  const status = await store.getStatus();
  assert.equal(status.usedCharacters, 0);
  assert.equal(status.periodStart, '2026-12-15');

  assert.equal(getPeriodStart(new Date('2027-01-14T12:00:00Z'), 15, 'UTC'), '2026-12-15');
  assert.equal(getPeriodStart(new Date('2027-01-15T12:00:00Z'), 15, 'UTC'), '2027-01-15');
});

test('caps the budget at 1,900,000 characters and reports the hard cap by default', async (t) => {
  const { filePath } = await tempUsage(t);
  const tooHigh = createUsageStore({ filePath, monthlyBudget: 5_000_000 });
  const defaultBudget = createUsageStore({ filePath });

  assert.equal(HARD_MONTHLY_CHAR_BUDGET, 1_900_000);
  assert.equal((await tooHigh.getStatus()).monthlyCharacters, 1_900_000);
  assert.equal((await defaultBudget.getStatus()).monthlyCharacters, 1_900_000);
});

test('the mock provider does not use the character budget', async (t) => {
  useMockEnv(t);
  const { store } = await tempUsage(t, { monthlyBudget: 5 });

  const result = await translateText(
    { text: 'hello world', source: 'en', target: 'es' },
    { usageStore: store }
  );

  assert.equal(result.isMock, true);
  assert.equal((await store.getStatus()).usedCharacters, 0);
});
