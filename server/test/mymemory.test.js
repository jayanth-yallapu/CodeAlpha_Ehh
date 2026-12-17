import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../app.js';
import { createDailyUsageStore, getDayStart, HARD_DAILY_CHAR_BUDGET } from '../dailyUsageStore.js';
import { translateText, validateTranslateRequest, TranslationError } from '../translationService.js';

const realFetch = globalThis.fetch;
const ENV_KEYS = ['TRANSLATION_PROVIDER'];

function useMyMemoryEnv(t) {
  const previous = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  process.env.TRANSLATION_PROVIDER = 'mymemory';
  t.after(() => {
    for (const key of ENV_KEYS) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
}

async function tempDailyStore(t, options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ehh-mymemory-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const filePath = path.join(dir, 'mymemory-usage.json');
  return { filePath, store: createDailyUsageStore({ filePath, ...options }) };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function stubMyMemory(t, handler, { delayMs = 0 } = {}) {
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init });
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    return handler(url, init);
  };
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  return calls;
}

function okTranslation(translatedText, extra = {}) {
  return jsonResponse({
    responseData: { translatedText, match: 1 },
    responseStatus: 200,
    quotaFinished: false,
    ...extra,
  });
}

function assertTranslationError(error, status, code) {
  return error instanceof TranslationError && error.status === status && error.code === code;
}

test('translates English to Hindi and Hindi to English through MyMemory', async (t) => {
  useMyMemoryEnv(t);
  const calls = stubMyMemory(t, (url) => {
    const langpair = new URL(url).searchParams.get('langpair');
    if (langpair === 'en|hi') return okTranslation('नमस्ते');
    if (langpair === 'hi|en') return okTranslation('Hello');
    throw new Error(`Unexpected langpair: ${langpair}`);
  });
  const { store } = await tempDailyStore(t, { dailyBudget: 100 });

  const toHindi = await translateText(
    { text: 'Hello', source: 'en', target: 'hi' },
    { dailyUsageStore: store }
  );
  assert.deepEqual(toHindi, {
    translatedText: 'नमस्ते',
    detectedSource: 'en',
    target: 'hi',
    provider: 'mymemory',
    isMock: false,
    notice: null,
  });

  const toEnglish = await translateText(
    { text: 'नमस्ते', source: 'hi', target: 'en' },
    { dailyUsageStore: store }
  );
  assert.equal(toEnglish.translatedText, 'Hello');
  assert.equal(toEnglish.detectedSource, 'hi');
  assert.equal(toEnglish.target, 'en');

  assert.equal(calls.length, 2);
  const firstUrl = new URL(calls[0].url);
  assert.equal(firstUrl.origin + firstUrl.pathname, 'https://api.mymemory.translated.net/get');
  assert.equal(firstUrl.searchParams.get('q'), 'Hello');
  assert.equal(firstUrl.searchParams.get('langpair'), 'en|hi');
  assert.equal(firstUrl.searchParams.get('key'), null, 'anonymous access must not send a key');
  assert.equal(firstUrl.searchParams.get('de'), null, 'anonymous access must not send an email');
  assert.equal(calls[0].init.method, 'GET');

  const status = await store.getStatus();
  assert.equal(status.usedCharacters, 'Hello'.length + 'नमस्ते'.length);
  assert.equal(status.remainingCharacters, 100 - status.usedCharacters);
});

test('translates English to Telugu and Telugu to English through MyMemory', async (t) => {
  useMyMemoryEnv(t);
  const calls = stubMyMemory(t, (url) => {
    const langpair = new URL(url).searchParams.get('langpair');
    if (langpair === 'en|te') return okTranslation('నమస్కారం');
    if (langpair === 'te|en') return okTranslation('Hello');
    throw new Error(`Unexpected langpair: ${langpair}`);
  });
  const { store } = await tempDailyStore(t, { dailyBudget: 100 });

  const toTelugu = await translateText(
    { text: 'Hello', source: 'en', target: 'te' },
    { dailyUsageStore: store }
  );
  assert.equal(toTelugu.translatedText, 'నమస్కారం');
  assert.equal(toTelugu.detectedSource, 'en');
  assert.equal(toTelugu.target, 'te');

  const toEnglish = await translateText(
    { text: 'నమస్కారం', source: 'te', target: 'en' },
    { dailyUsageStore: store }
  );
  assert.equal(toEnglish.translatedText, 'Hello');
  assert.equal(toEnglish.detectedSource, 'te');
  assert.equal(calls.length, 2);
});

test('uses autodetect when source is missing and reads the detected language', async (t) => {
  useMyMemoryEnv(t);
  const calls = stubMyMemory(t, () =>
    okTranslation('Hello', {
      responseData: { translatedText: 'Hello', detectedLanguage: 'hi', match: 1 },
      matches: [{ source: 'hi-IN', target: 'en-GB' }],
    })
  );
  const { store } = await tempDailyStore(t, { dailyBudget: 100 });

  const result = await translateText(
    { text: 'नमस्ते', target: 'en' },
    { dailyUsageStore: store }
  );

  assert.equal(result.translatedText, 'Hello');
  assert.equal(result.detectedSource, 'hi');
  assert.equal(result.target, 'en');

  const url = new URL(calls[0].url);
  assert.equal(url.searchParams.get('langpair'), 'autodetect|en');
  assert.equal(url.searchParams.get('q'), 'नमस्ते');
});

test('falls back to the first match source when detectedLanguage is missing', async (t) => {
  useMyMemoryEnv(t);
  stubMyMemory(t, () =>
    okTranslation('Hello', {
      responseData: { translatedText: 'Hello', match: 1 },
      matches: [{ source: 'te-IN', target: 'en-GB' }],
    })
  );
  const { store } = await tempDailyStore(t, { dailyBudget: 100 });

  const result = await translateText(
    { text: 'నమస్కారం', target: 'en' },
    { dailyUsageStore: store }
  );
  assert.equal(result.detectedSource, 'te');
});

test('normalizes language codes such as zh to zh-CN', async (t) => {
  useMyMemoryEnv(t);
  const calls = stubMyMemory(t, () => okTranslation('你好'));
  const { store } = await tempDailyStore(t, { dailyBudget: 100 });

  const result = await translateText(
    { text: 'Hello', source: 'en', target: 'zh' },
    { dailyUsageStore: store }
  );
  assert.equal(result.translatedText, '你好');
  assert.equal(result.target, 'zh');
  assert.equal(new URL(calls[0].url).searchParams.get('langpair'), 'en|zh-CN');
});

test('rejects unsupported language pairs before calling MyMemory and spends no quota', async (t) => {
  useMyMemoryEnv(t);
  const calls = stubMyMemory(t, () => okTranslation('should not be called'));
  const { store } = await tempDailyStore(t, { dailyBudget: 100 });

  await assert.rejects(
    () => translateText({ text: 'Hello', source: 'en', target: 'en' }, { dailyUsageStore: store }),
    (error) => assertTranslationError(error, 400, 'UNSUPPORTED_LANGUAGE_PAIR')
  );

  await assert.rejects(
    () => translateText({ text: 'Hello', source: 'xx', target: 'en' }, { dailyUsageStore: store }),
    (error) => assertTranslationError(error, 400, 'UNSUPPORTED_LANGUAGE_PAIR')
  );

  assert.equal(calls.length, 0);
  assert.equal((await store.getStatus()).usedCharacters, 0);
});

test('maps a provider-reported unsupported pair to UNSUPPORTED_LANGUAGE_PAIR', async (t) => {
  useMyMemoryEnv(t);
  const calls = stubMyMemory(t, () =>
    jsonResponse({
      responseStatus: '403',
      responseDetails: "'XX' IS AN INVALID SOURCE LANGUAGE . EXAMPLE: LANGPAIR=EN|IT",
      responseData: { translatedText: "'XX' IS AN INVALID SOURCE LANGUAGE" },
    })
  );
  const { store } = await tempDailyStore(t, { dailyBudget: 100 });

  await assert.rejects(
    () => translateText({ text: 'Hello', source: 'en', target: 'hi' }, { dailyUsageStore: store }),
    (error) => assertTranslationError(error, 400, 'UNSUPPORTED_LANGUAGE_PAIR')
  );
  assert.equal(calls.length, 1);
});

test('rejects invalid input and oversized text before calling MyMemory', async (t) => {
  useMyMemoryEnv(t);
  const calls = stubMyMemory(t, () => okTranslation('should not be called'));
  const { store } = await tempDailyStore(t, { dailyBudget: 1000 });

  assert.throws(
    () => validateTranslateRequest({ text: '   ', target: 'hi' }),
    (error) => assertTranslationError(error, 400, 'EMPTY_TEXT')
  );
  assert.throws(
    () => validateTranslateRequest({ text: 'Hello', target: 'not a code' }),
    (error) => assertTranslationError(error, 400, 'INVALID_TARGET')
  );
  assert.doesNotThrow(() => validateTranslateRequest({ text: 'a'.repeat(5000), target: 'hi' }));
  assert.throws(
    () => validateTranslateRequest({ text: 'a'.repeat(5001), target: 'hi' }),
    (error) => assertTranslationError(error, 400, 'TEXT_TOO_LONG')
  );

  // 501 ASCII bytes is over MyMemory's 500-byte request limit.
  await assert.rejects(
    () => translateText({ text: 'a'.repeat(501), source: 'en', target: 'hi' }, { dailyUsageStore: store }),
    (error) => assertTranslationError(error, 400, 'TEXT_TOO_LONG')
  );

  // 200 Hindi characters are 600 UTF-8 bytes, also over the limit.
  await assert.rejects(
    () => translateText({ text: 'न'.repeat(200), source: 'hi', target: 'en' }, { dailyUsageStore: store }),
    (error) => assertTranslationError(error, 400, 'TEXT_TOO_LONG')
  );

  assert.equal(calls.length, 0);
  assert.equal((await store.getStatus()).usedCharacters, 0);

  // Exactly 500 ASCII bytes is allowed.
  const result = await translateText(
    { text: 'a'.repeat(500), source: 'en', target: 'hi' },
    { dailyUsageStore: store }
  );
  assert.equal(result.provider, 'mymemory');
  assert.equal(calls.length, 1);
});

test('enforces the 500 UTF-8 byte limit with Hindi and Telugu text', async (t) => {
  useMyMemoryEnv(t);
  const calls = stubMyMemory(t, () => okTranslation('translated'));
  const { store } = await tempDailyStore(t, { dailyBudget: 1000 });

  // Hindi and Telugu characters are 3 UTF-8 bytes each.
  const hindi166 = 'न'.repeat(166);
  const hindi167 = 'न'.repeat(167);
  const telugu166 = 'త'.repeat(166);
  const telugu167 = 'త'.repeat(167);

  assert.equal(hindi166.length, 166, '166 characters is below the 500-character limit');
  assert.equal(Buffer.byteLength(hindi166, 'utf8'), 498);
  assert.equal(Buffer.byteLength(hindi167, 'utf8'), 501);
  assert.equal(Buffer.byteLength(telugu166, 'utf8'), 498);
  assert.equal(Buffer.byteLength(telugu167, 'utf8'), 501);

  await assert.rejects(
    () => translateText({ text: hindi167, source: 'hi', target: 'en' }, { dailyUsageStore: store }),
    (error) => assertTranslationError(error, 400, 'TEXT_TOO_LONG')
  );
  await assert.rejects(
    () => translateText({ text: telugu167, source: 'te', target: 'en' }, { dailyUsageStore: store }),
    (error) => assertTranslationError(error, 400, 'TEXT_TOO_LONG')
  );
  assert.equal(calls.length, 0);
  assert.equal((await store.getStatus()).usedCharacters, 0);

  const hindiResult = await translateText(
    { text: hindi166, source: 'hi', target: 'en' },
    { dailyUsageStore: store }
  );
  assert.equal(hindiResult.translatedText, 'translated');
  const teluguResult = await translateText(
    { text: telugu166, source: 'te', target: 'en' },
    { dailyUsageStore: store }
  );
  assert.equal(teluguResult.translatedText, 'translated');
  assert.equal(calls.length, 2);
  assert.equal((await store.getStatus()).usedCharacters, 332);
});

test('counts mixed-script and emoji text by UTF-8 bytes', async (t) => {
  useMyMemoryEnv(t);
  const calls = stubMyMemory(t, () => okTranslation('translated'));
  const { store } = await tempDailyStore(t, { dailyBudget: 1000 });

  // "Hello " is 6 bytes. 164 Hindi characters add 492 bytes = 498 (allowed).
  // 165 Hindi characters add 495 bytes = 501 (rejected).
  const mixedAllowed = `Hello ${'न'.repeat(164)}`;
  const mixedTooLong = `Hello ${'न'.repeat(165)}`;
  assert.equal(Buffer.byteLength(mixedAllowed, 'utf8'), 498);
  assert.equal(Buffer.byteLength(mixedTooLong, 'utf8'), 501);

  await assert.rejects(
    () => translateText({ text: mixedTooLong, source: 'hi', target: 'en' }, { dailyUsageStore: store }),
    (error) => assertTranslationError(error, 400, 'TEXT_TOO_LONG')
  );
  assert.equal(calls.length, 0);

  const mixedResult = await translateText(
    { text: mixedAllowed, source: 'hi', target: 'en' },
    { dailyUsageStore: store }
  );
  assert.equal(mixedResult.translatedText, 'translated');

  // Emoji are 4 UTF-8 bytes each (and 2 JavaScript string units).
  const emojiAllowed = '😀'.repeat(125);
  const emojiTooLong = '😀'.repeat(126);
  assert.equal(Buffer.byteLength(emojiAllowed, 'utf8'), 500);
  assert.equal(Buffer.byteLength(emojiTooLong, 'utf8'), 504);

  await assert.rejects(
    () => translateText({ text: emojiTooLong, source: 'en', target: 'hi' }, { dailyUsageStore: store }),
    (error) => assertTranslationError(error, 400, 'TEXT_TOO_LONG')
  );
  const emojiResult = await translateText(
    { text: emojiAllowed, source: 'en', target: 'hi' },
    { dailyUsageStore: store }
  );
  assert.equal(emojiResult.translatedText, 'translated');
  assert.equal(calls.length, 2);
});

test('rejects before calling MyMemory when the daily app quota is exhausted', async (t) => {
  useMyMemoryEnv(t);
  const calls = stubMyMemory(t, () => okTranslation('नमस्ते'));
  const { store } = await tempDailyStore(t, { dailyBudget: 5 });

  const first = await translateText(
    { text: 'Hello', source: 'en', target: 'hi' },
    { dailyUsageStore: store }
  );
  assert.equal(first.translatedText, 'नमस्ते');

  await assert.rejects(
    () => translateText({ text: 'Hi', source: 'en', target: 'hi' }, { dailyUsageStore: store }),
    (error) => assertTranslationError(error, 429, 'QUOTA_EXCEEDED')
  );

  assert.equal(calls.length, 1);
  const status = await store.getStatus();
  assert.equal(status.usedCharacters, 5);
  assert.equal(status.remainingCharacters, 0);
});

test('concurrent requests cannot exceed the daily quota', async (t) => {
  useMyMemoryEnv(t);
  const calls = stubMyMemory(t, () => okTranslation('नमस्ते'), { delayMs: 20 });
  const { store } = await tempDailyStore(t, { dailyBudget: 10 });

  const input = { text: 'abc', source: 'en', target: 'hi' };
  const results = await Promise.allSettled(
    Array.from({ length: 5 }, () => translateText(input, { dailyUsageStore: store }))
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
  assert.equal((await store.getStatus()).usedCharacters, 9);
});

test('daily usage persists across server restarts', async (t) => {
  useMyMemoryEnv(t);
  const calls = stubMyMemory(t, () => okTranslation('नमस्ते'));
  const { filePath, store: firstStore } = await tempDailyStore(t, { dailyBudget: 10 });

  await firstStore.reserve(9);

  // A new store instance simulates a new server process with empty memory.
  const restartedStore = createDailyUsageStore({ filePath, dailyBudget: 10 });
  const status = await restartedStore.getStatus();
  assert.equal(status.usedCharacters, 9);
  assert.equal(status.remainingCharacters, 1);

  await assert.rejects(
    () => translateText({ text: 'ab', source: 'en', target: 'hi' }, { dailyUsageStore: restartedStore }),
    (error) => assertTranslationError(error, 429, 'QUOTA_EXCEEDED')
  );
  assert.equal(calls.length, 0);

  const result = await translateText(
    { text: 'a', source: 'en', target: 'hi' },
    { dailyUsageStore: restartedStore }
  );
  assert.equal(result.translatedText, 'नमस्ते');
  assert.equal(calls.length, 1);
  assert.equal((await restartedStore.getStatus()).usedCharacters, 10);
});

test('daily usage resets at midnight in the configured time zone', async (t) => {
  let current = new Date('2026-12-17T23:59:59Z');
  const { store } = await tempDailyStore(t, {
    dailyBudget: 5,
    timeZone: 'UTC',
    now: () => current,
  });

  await store.reserve(5);
  await assert.rejects(() => store.reserve(1), (error) => error.code === undefined && error.name === 'QuotaExceededError');

  current = new Date('2026-12-18T00:00:00Z');
  const status = await store.getStatus();
  assert.equal(status.usedCharacters, 0);
  assert.equal(status.remainingCharacters, 5);
  assert.equal(status.periodStart, '2026-12-18');

  await store.reserve(5);
  assert.equal((await store.getStatus()).usedCharacters, 5);

  // Asia/Kolkata is UTC+05:30. 18:29:59Z is 23:59:59 local on the 17th.
  assert.equal(getDayStart(new Date('2026-12-17T18:29:59Z'), 'Asia/Kolkata'), '2026-12-17');
  assert.equal(getDayStart(new Date('2026-12-17T18:30:00Z'), 'Asia/Kolkata'), '2026-12-18');
});

test('caps the daily budget at 4,500 characters and reports the hard cap by default', async (t) => {
  const { filePath } = await tempDailyStore(t);
  const tooHigh = createDailyUsageStore({ filePath, dailyBudget: 50_000 });
  const defaultBudget = createDailyUsageStore({ filePath });

  assert.equal(HARD_DAILY_CHAR_BUDGET, 4500);
  assert.equal((await tooHigh.getStatus()).dailyCharacters, 4500);
  assert.equal((await defaultBudget.getStatus()).dailyCharacters, 4500);
});

test('handles provider-side quota exhaustion separately from app quota', async (t) => {
  useMyMemoryEnv(t);
  const { store } = await tempDailyStore(t, { dailyBudget: 100 });

  // MyMemory returns HTTP 200 with responseStatus "429" and quotaFinished.
  stubMyMemory(t, () =>
    jsonResponse({
      responseStatus: '429',
      quotaFinished: true,
      responseDetails: 'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY. NEXT AVAILABLE IN 10 HOURS 00 MINUTES 00 SECONDS',
      responseData: { translatedText: 'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY.' },
    })
  );

  await assert.rejects(
    () => translateText({ text: 'Hello', source: 'en', target: 'hi' }, { dailyUsageStore: store }),
    (error) => assertTranslationError(error, 429, 'PROVIDER_QUOTA_EXCEEDED')
  );

  // HTTP 429 from the provider is also provider-side quota exhaustion.
  stubMyMemory(t, () => jsonResponse({ error: 'rate limited' }, 429));
  await assert.rejects(
    () => translateText({ text: 'Hello', source: 'en', target: 'hi' }, { dailyUsageStore: store }),
    (error) => assertTranslationError(error, 429, 'PROVIDER_QUOTA_EXCEEDED')
  );

  // quotaFinished true with responseStatus 200 is also quota exhaustion.
  stubMyMemory(t, () => okTranslation('something', { quotaFinished: true }));
  await assert.rejects(
    () => translateText({ text: 'Hello', source: 'en', target: 'hi' }, { dailyUsageStore: store }),
    (error) => assertTranslationError(error, 429, 'PROVIDER_QUOTA_EXCEEDED')
  );

  // The app quota was reserved for each attempt, as with Azure failures.
  assert.equal((await store.getStatus()).usedCharacters, 15);
});

test('handles network failures and malformed responses', async (t) => {
  useMyMemoryEnv(t);
  const { store } = await tempDailyStore(t, { dailyBudget: 100 });
  const input = { text: 'Hello', source: 'en', target: 'hi' };

  stubMyMemory(t, () => {
    throw new TypeError('fetch failed');
  });
  await assert.rejects(
    () => translateText(input, { dailyUsageStore: store }),
    (error) => assertTranslationError(error, 502, 'PROVIDER_ERROR')
  );

  stubMyMemory(t, () => new Response('not json', { status: 200 }));
  await assert.rejects(
    () => translateText(input, { dailyUsageStore: store }),
    (error) => assertTranslationError(error, 502, 'BAD_PROVIDER_RESPONSE')
  );

  stubMyMemory(t, () => jsonResponse({ responseStatus: 200, responseData: {} }));
  await assert.rejects(
    () => translateText(input, { dailyUsageStore: store }),
    (error) => assertTranslationError(error, 502, 'BAD_PROVIDER_RESPONSE')
  );

  stubMyMemory(t, () => okTranslation('   '));
  await assert.rejects(
    () => translateText(input, { dailyUsageStore: store }),
    (error) => assertTranslationError(error, 502, 'BAD_PROVIDER_RESPONSE')
  );

  stubMyMemory(t, () => jsonResponse({ error: 'server error' }, 500));
  await assert.rejects(
    () => translateText(input, { dailyUsageStore: store }),
    (error) => assertTranslationError(error, 502, 'PROVIDER_ERROR')
  );
});

test('never treats untranslated original text as a successful translation', async (t) => {
  useMyMemoryEnv(t);
  const { store } = await tempDailyStore(t, { dailyBudget: 100 });

  stubMyMemory(t, () => okTranslation('Hello'));
  await assert.rejects(
    () => translateText({ text: 'Hello', source: 'en', target: 'hi' }, { dailyUsageStore: store }),
    (error) => assertTranslationError(error, 502, 'UNTRANSLATED_TEXT')
  );

  // Whitespace and case differences still count as the original text.
  stubMyMemory(t, () => okTranslation('  hello  '));
  await assert.rejects(
    () => translateText({ text: 'Hello', source: 'en', target: 'hi' }, { dailyUsageStore: store }),
    (error) => assertTranslationError(error, 502, 'UNTRANSLATED_TEXT')
  );
});

test('API reports daily MyMemory quota and returns the fixed response shape', async (t) => {
  useMyMemoryEnv(t);
  const { store } = await tempDailyStore(t, { dailyBudget: 100 });

  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://api.mymemory.translated.net/')) {
      return okTranslation('नमस्ते');
    }
    return realFetch(input, init);
  };
  t.after(() => {
    globalThis.fetch = realFetch;
  });

  const app = createApp({ dailyUsageStore: store });
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  const usageBefore = await realFetch(`${base}/api/usage`).then((response) => response.json());
  assert.equal(usageBefore.provider, 'mymemory');
  assert.equal(usageBefore.isMock, false);
  assert.equal(usageBefore.quota.dailyCharacters, 100);
  assert.equal(usageBefore.quota.usedCharacters, 0);
  assert.equal(usageBefore.quota.remainingCharacters, 100);
  assert.equal(typeof usageBefore.quota.periodStart, 'string');
  assert.equal(usageBefore.quota.timeZone, 'UTC');

  const health = await realFetch(`${base}/api/health`).then((response) => response.json());
  assert.deepEqual(health.availableProviders, ['mock', 'microsoft', 'mymemory']);
  assert.equal(health.maxTextLength, 5000);
  assert.deepEqual(health.limits, { maxCharacters: 5000, maxUtf8Bytes: 500 });

  const response = await realFetch(`${base}/api/translate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'Hello', source: 'en', target: 'hi' }),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    translatedText: 'नमस्ते',
    detectedSource: 'en',
    target: 'hi',
    provider: 'mymemory',
    isMock: false,
    notice: null,
  });

  const usageAfter = await realFetch(`${base}/api/usage`).then((response) => response.json());
  assert.equal(usageAfter.quota.usedCharacters, 5);
  assert.equal(usageAfter.quota.remainingCharacters, 95);
});
