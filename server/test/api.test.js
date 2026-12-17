import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../app.js';
import { createUsageStore } from '../usageStore.js';

const realFetch = globalThis.fetch;
const ENV_KEYS = [
  'TRANSLATION_PROVIDER',
  'AZURE_TRANSLATOR_KEY',
  'AZURE_TRANSLATOR_REGION',
  'AZURE_TRANSLATOR_ENDPOINT',
];

function setEnv(t, values) {
  const previous = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) {
    if (values[key] === undefined) delete process.env[key];
    else process.env[key] = values[key];
  }
  t.after(() => {
    for (const key of ENV_KEYS) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
}

const MICROSOFT_ENV = {
  TRANSLATION_PROVIDER: 'microsoft',
  AZURE_TRANSLATOR_KEY: 'secret-test-key',
  AZURE_TRANSLATOR_REGION: 'secret-test-region',
  AZURE_TRANSLATOR_ENDPOINT: 'https://azure.test',
};

async function tempStore(t, monthlyBudget) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ehh-api-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return createUsageStore({ filePath: path.join(dir, 'usage.json'), monthlyBudget });
}

async function startServer(t, store) {
  const app = createApp({ usageStore: store });
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

function stubAzure(t) {
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://azure.test/')) {
      calls.push({ url, init });
      return new Response(
        JSON.stringify([
          {
            detectedLanguage: { language: 'en', score: 1 },
            translations: [{ text: 'Hola', to: 'es' }],
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return realFetch(input, init);
  };
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  return calls;
}

async function requestJson(base, pathname, options) {
  const response = await realFetch(`${base}${pathname}`, options);
  const text = await response.text();
  return { status: response.status, text, body: text ? JSON.parse(text) : null };
}

function postTranslate(base, body) {
  return requestJson(base, '/api/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('health and usage endpoints report remaining quota and no credentials', async (t) => {
  setEnv(t, MICROSOFT_ENV);
  const store = await tempStore(t, 100);
  const base = await startServer(t, store);

  const health = await requestJson(base, '/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.body.provider, 'microsoft');
  assert.equal(health.body.isMock, false);
  assert.deepEqual(health.body.availableProviders, ['mock', 'microsoft', 'mymemory']);
  assert.equal(health.body.maxTextLength, 5000);
  assert.deepEqual(health.body.limits, { maxCharacters: 5000, maxUtf8Bytes: null });
  assert.equal(health.body.quota.monthlyCharacters, 100);
  assert.equal(health.body.quota.remainingCharacters, 100);
  assert.equal(typeof health.body.quota.periodStart, 'string');
  assert.ok(!health.text.includes('secret-test-key'));
  assert.ok(!health.text.includes('secret-test-region'));

  const usage = await requestJson(base, '/api/usage');
  assert.equal(usage.status, 200);
  assert.equal(usage.body.provider, 'microsoft');
  assert.equal(usage.body.quota.remainingCharacters, 100);
  assert.ok(!usage.text.includes('secret-test-key'));
  assert.ok(!usage.text.includes('secret-test-region'));
});

test('translates with Microsoft, counts characters, and keeps the response shape', async (t) => {
  setEnv(t, MICROSOFT_ENV);
  const calls = stubAzure(t);
  const store = await tempStore(t, 100);
  const base = await startServer(t, store);

  const result = await postTranslate(base, { text: 'Hello', source: 'en', target: 'es' });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, {
    translatedText: 'Hola',
    detectedSource: 'en',
    target: 'es',
    provider: 'microsoft',
    isMock: false,
    notice: null,
  });

  assert.equal(calls.length, 1);
  const url = new URL(calls[0].url);
  assert.equal(url.origin + url.pathname, 'https://azure.test/translate');
  assert.equal(url.searchParams.get('api-version'), '3.0');
  assert.equal(url.searchParams.get('to'), 'es');
  assert.equal(url.searchParams.get('from'), 'en');
  assert.equal(url.searchParams.get('key'), null, 'the key must not be in the URL');
  assert.equal(calls[0].init.headers['Ocp-Apim-Subscription-Key'], 'secret-test-key');
  assert.equal(calls[0].init.headers['Ocp-Apim-Subscription-Region'], 'secret-test-region');
  assert.deepEqual(JSON.parse(calls[0].init.body), [{ Text: 'Hello' }]);

  const usage = await requestJson(base, '/api/usage');
  assert.equal(usage.body.quota.usedCharacters, 5);
  assert.equal(usage.body.quota.remainingCharacters, 95);
});

test('returns 429 QUOTA_EXCEEDED without calling Microsoft when the budget is exhausted', async (t) => {
  setEnv(t, MICROSOFT_ENV);
  const calls = stubAzure(t);
  const store = await tempStore(t, 5);
  const base = await startServer(t, store);

  const first = await postTranslate(base, { text: 'Hello', target: 'es' });
  assert.equal(first.status, 200);

  const second = await postTranslate(base, { text: 'Hi', target: 'es' });
  assert.equal(second.status, 429);
  assert.equal(second.body.error.code, 'QUOTA_EXCEEDED');
  assert.equal(calls.length, 1);

  const usage = await requestJson(base, '/api/usage');
  assert.equal(usage.body.quota.remainingCharacters, 0);
});

test('returns 503 PROVIDER_NOT_CONFIGURED and spends no quota without credentials', async (t) => {
  setEnv(t, { TRANSLATION_PROVIDER: 'microsoft' });
  const calls = stubAzure(t);
  const store = await tempStore(t, 10);
  const base = await startServer(t, store);

  const result = await postTranslate(base, { text: 'Hello', target: 'es' });
  assert.equal(result.status, 503);
  assert.equal(result.body.error.code, 'PROVIDER_NOT_CONFIGURED');
  assert.equal(calls.length, 0);

  const usage = await requestJson(base, '/api/usage');
  assert.equal(usage.body.quota.remainingCharacters, 10);
});

test('the mock provider stays available and does not use quota', async (t) => {
  setEnv(t, { TRANSLATION_PROVIDER: 'mock' });
  const store = await tempStore(t, 5);
  const base = await startServer(t, store);

  const result = await postTranslate(base, { text: 'Hello world', target: 'es' });
  assert.equal(result.status, 200);
  assert.equal(result.body.provider, 'mock');
  assert.equal(result.body.isMock, true);
  assert.equal(result.body.translatedText, '[MOCK en→es] Hello world');

  const usage = await requestJson(base, '/api/usage');
  assert.equal(usage.body.quota.remainingCharacters, 5);

  const health = await requestJson(base, '/api/health');
  assert.equal(health.body.maxTextLength, 5000);
  assert.deepEqual(health.body.limits, { maxCharacters: 5000, maxUtf8Bytes: null });
});
