// MyMemory translation provider (anonymous access).
// Endpoint: https://api.mymemory.translated.net/get
// No account, API key, email, or credit card is used.
//
// Official docs: https://mymemory.translated.net/doc/spec.php
// Usage limits:  https://mymemory.translated.net/doc/usagelimits.php
//
// Notes:
// - MyMemory accepts at most 500 bytes of UTF-8 text per request.
// - Source language "autodetect" is used when the request has no source.
// - MyMemory often returns errors with HTTP 200. The body has responseStatus
//   (a string such as "403" or "429"), quotaFinished, and responseDetails.
// - MyMemory returns the original text when it cannot translate. That is not
//   treated as a successful translation.

const ENDPOINT = 'https://api.mymemory.translated.net/get';
const REQUEST_TIMEOUT_MS = 15000;
export const MYMEMORY_MAX_BYTES = 500;

// App language code -> MyMemory language code.
const LANGUAGE_CODES = {
  en: 'en',
  hi: 'hi',
  bn: 'bn',
  mr: 'mr',
  ta: 'ta',
  te: 'te',
  gu: 'gu',
  pa: 'pa',
  ur: 'ur',
  es: 'es',
  fr: 'fr',
  de: 'de',
  it: 'it',
  pt: 'pt',
  ru: 'ru',
  ar: 'ar',
  ja: 'ja',
  ko: 'ko',
  zh: 'zh-CN',
  tr: 'tr',
  nl: 'nl',
  pl: 'pl',
  vi: 'vi',
  th: 'th',
  id: 'id',
};

function providerError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

// Normalize an app language code (for example "en", "zh", "en-US") to a MyMemory code.
export function normalizeLanguageCode(code) {
  if (typeof code !== 'string') return null;
  const lower = code.trim().toLowerCase();
  if (!lower) return null;
  const base = lower.split('-')[0];
  return LANGUAGE_CODES[base] || null;
}

// Normalize a language code from a MyMemory response back to an app code.
function toAppLanguageCode(code) {
  if (typeof code !== 'string') return null;
  const lower = code.trim().toLowerCase();
  if (!lower) return null;
  const base = lower.split('-')[0];
  return LANGUAGE_CODES[base] ? base : null;
}

function normalizeText(text) {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

function detailText(data) {
  const detail = data?.responseDetails || data?.responseData?.translatedText || '';
  return typeof detail === 'string' ? detail.toUpperCase() : '';
}

function isQuotaDetail(detail) {
  return (
    detail.includes('USED ALL AVAILABLE FREE TRANSLATIONS') ||
    detail.includes('MYMEMORY WARNING') ||
    detail.includes('DAILY REQUEST LIMIT')
  );
}

function isUnsupportedPairDetail(detail) {
  return (
    detail.includes('INVALID LANGUAGE PAIR') ||
    detail.includes('DISTINCT LANGUAGES') ||
    detail.includes('INVALID SOURCE LANGUAGE') ||
    detail.includes('INVALID TARGET LANGUAGE') ||
    detail.includes('LANGPAIR') ||
    detail.includes('NO CONTENT')
  );
}

// Check the input before quota is reserved and before MyMemory is called.
function validateInput({ text, source, target }) {
  const targetCode = normalizeLanguageCode(target);
  if (!targetCode) {
    throw providerError('UNSUPPORTED_LANGUAGE_PAIR', 'The target language is not supported by MyMemory.');
  }

  let sourceCode = null;
  if (source) {
    sourceCode = normalizeLanguageCode(source);
    if (!sourceCode) {
      throw providerError('UNSUPPORTED_LANGUAGE_PAIR', 'The source language is not supported by MyMemory.');
    }
    if (sourceCode === targetCode) {
      throw providerError('UNSUPPORTED_LANGUAGE_PAIR', 'Source and target languages must be different.');
    }
  }

  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > MYMEMORY_MAX_BYTES) {
    throw providerError(
      'TEXT_TOO_LONG',
      `Text is too long for MyMemory. The limit is ${MYMEMORY_MAX_BYTES} bytes (about ${MYMEMORY_MAX_BYTES} English characters).`
    );
  }

  return { sourceCode, targetCode };
}

async function translate({ text, source, target }) {
  const { sourceCode, targetCode } = validateInput({ text, source, target });

  const url = new URL(ENDPOINT);
  url.searchParams.set('q', text);
  url.searchParams.set('langpair', `${sourceCode || 'autodetect'}|${targetCode}`);

  let response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    throw providerError('PROVIDER_ERROR', `MyMemory request failed: ${error?.name || 'network error'}`);
  }

  if (response.status === 429) {
    throw providerError('PROVIDER_QUOTA_EXCEEDED', 'MyMemory daily limit reached.');
  }

  let data;
  try {
    data = await response.json();
  } catch {
    if (!response.ok) {
      throw providerError('PROVIDER_ERROR', `MyMemory returned HTTP ${response.status}.`);
    }
    throw providerError('BAD_PROVIDER_RESPONSE', 'MyMemory returned invalid JSON.');
  }

  const detail = detailText(data);
  const status = Number(data?.responseStatus);

  // Provider-side quota exhaustion. This is separate from our app quota.
  if (data?.quotaFinished === true || status === 429 || isQuotaDetail(detail)) {
    throw providerError('PROVIDER_QUOTA_EXCEEDED', 'MyMemory daily limit reached.');
  }

  if (!response.ok) {
    if (isUnsupportedPairDetail(detail)) {
      throw providerError('UNSUPPORTED_LANGUAGE_PAIR', 'This language pair is not supported by MyMemory.');
    }
    throw providerError('PROVIDER_ERROR', `MyMemory returned HTTP ${response.status}.`);
  }

  if (status !== 200) {
    if (isUnsupportedPairDetail(detail)) {
      throw providerError('UNSUPPORTED_LANGUAGE_PAIR', 'This language pair is not supported by MyMemory.');
    }
    if (detail.includes('QUERY LENGTH LIMIT EXCEEDED')) {
      throw providerError('TEXT_TOO_LONG', `Text is too long for MyMemory. The limit is ${MYMEMORY_MAX_BYTES} bytes.`);
    }
    throw providerError('PROVIDER_ERROR', `MyMemory returned status ${Number.isFinite(status) ? status : 'unknown'}.`);
  }

  const translatedText = data?.responseData?.translatedText;
  if (typeof translatedText !== 'string' || translatedText.trim().length === 0) {
    throw providerError('BAD_PROVIDER_RESPONSE', 'MyMemory returned an unexpected response shape.');
  }

  // Some errors arrive with responseStatus 200 and the message in translatedText.
  const translatedUpper = translatedText.toUpperCase();
  if (isQuotaDetail(translatedUpper)) {
    throw providerError('PROVIDER_QUOTA_EXCEEDED', 'MyMemory daily limit reached.');
  }
  if (isUnsupportedPairDetail(translatedUpper)) {
    throw providerError('UNSUPPORTED_LANGUAGE_PAIR', 'This language pair is not supported by MyMemory.');
  }
  if (translatedUpper.includes('QUERY LENGTH LIMIT EXCEEDED')) {
    throw providerError('TEXT_TOO_LONG', `Text is too long for MyMemory. The limit is ${MYMEMORY_MAX_BYTES} bytes.`);
  }

  // Never treat the untranslated original text as a successful translation.
  if (normalizeText(translatedText) === normalizeText(text)) {
    throw providerError('UNTRANSLATED_TEXT', 'MyMemory returned the original text without translating it.');
  }

  let detectedSource;
  if (sourceCode) {
    detectedSource = toAppLanguageCode(source) || source;
  } else {
    const detected =
      data?.responseData?.detectedLanguage ||
      (Array.isArray(data?.matches) ? data.matches[0]?.source : null);
    detectedSource = toAppLanguageCode(detected) || 'en';
  }

  return {
    translatedText,
    detectedSource,
    target,
  };
}

const mymemoryProvider = {
  name: 'mymemory',
  isMock: false,
  quotaPeriod: 'daily',
  limits: { maxUtf8Bytes: MYMEMORY_MAX_BYTES },
  validateInput,
  translate,
};

export default mymemoryProvider;
