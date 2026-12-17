import { getActiveProvider } from './providers/index.js';
import { usageStore as defaultUsageStore, QuotaExceededError } from './usageStore.js';
import { dailyUsageStore as defaultDailyUsageStore } from './dailyUsageStore.js';

export const MAX_TEXT_LENGTH = 5000;

const LANGUAGE_CODE = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;

export class TranslationError extends Error {
  constructor(status, code, message, detail) {
    super(message);
    this.status = status;
    this.code = code;
    this.detail = detail; // for server logs only, never sent to the client
  }
}

// Check the request body from the browser.
export function validateTranslateRequest(body) {
  if (!body || typeof body !== 'object') {
    throw new TranslationError(400, 'INVALID_REQUEST', 'Please send a JSON body.');
  }

  const { text, source, target } = body;

  if (typeof text !== 'string' || text.trim().length === 0) {
    throw new TranslationError(400, 'EMPTY_TEXT', 'Please enter some text to translate.');
  }

  if (text.length > MAX_TEXT_LENGTH) {
    throw new TranslationError(
      400,
      'TEXT_TOO_LONG',
      `Text is too long. The limit is ${MAX_TEXT_LENGTH} characters.`
    );
  }

  if (typeof target !== 'string' || !LANGUAGE_CODE.test(target)) {
    throw new TranslationError(400, 'INVALID_TARGET', 'Please choose a valid target language.');
  }

  const hasSource = source !== undefined && source !== null && source !== '' && source !== 'auto';
  if (hasSource && (typeof source !== 'string' || !LANGUAGE_CODE.test(source))) {
    throw new TranslationError(400, 'INVALID_SOURCE', 'Please choose a valid source language.');
  }

  return {
    text,
    source: hasSource ? source : undefined,
    target,
  };
}

// Pick the quota store for the active provider. Each provider has its own budget.
export function getQuotaStore(provider, { usageStore = defaultUsageStore, dailyUsageStore = defaultDailyUsageStore } = {}) {
  return provider.quotaPeriod === 'daily' ? dailyUsageStore : usageStore;
}

// Map a provider error to a client-safe TranslationError.
function toProviderTranslationError(error) {
  const code = error?.code;

  if (code === 'PROVIDER_QUOTA_EXCEEDED') {
    return new TranslationError(
      429,
      'PROVIDER_QUOTA_EXCEEDED',
      'The translation service daily limit is reached. Please try again tomorrow.',
      error
    );
  }
  if (code === 'UNSUPPORTED_LANGUAGE_PAIR') {
    return new TranslationError(
      400,
      'UNSUPPORTED_LANGUAGE_PAIR',
      'This language pair is not supported by the translation service. Please choose another pair.',
      error
    );
  }
  if (code === 'TEXT_TOO_LONG') {
    return new TranslationError(
      400,
      'TEXT_TOO_LONG',
      error.message || 'Text is too long for this translation service.',
      error
    );
  }
  if (code === 'UNTRANSLATED_TEXT') {
    return new TranslationError(
      502,
      'UNTRANSLATED_TEXT',
      'The translation service could not translate this text. Try different text or another language pair.',
      error
    );
  }
  if (code === 'BAD_PROVIDER_RESPONSE') {
    return new TranslationError(
      502,
      'BAD_PROVIDER_RESPONSE',
      'Translation service returned an unexpected result.',
      error
    );
  }
  return new TranslationError(
    502,
    'PROVIDER_ERROR',
    'Translation service is not available. Please try again.',
    error
  );
}

// Ask the active provider for a translation and return one fixed shape.
export async function translateText(
  input,
  { usageStore = defaultUsageStore, dailyUsageStore = defaultDailyUsageStore } = {}
) {
  const provider = getActiveProvider();

  // A real provider must be configured before we reserve quota for it.
  if (typeof provider.assertConfigured === 'function') {
    try {
      provider.assertConfigured();
    } catch (error) {
      throw new TranslationError(
        503,
        'PROVIDER_NOT_CONFIGURED',
        'Translation service is not configured. Please try again later.',
        error
      );
    }
  }

  // Provider-specific input checks (for example MyMemory's 500-byte limit).
  // These run before quota is reserved, so rejected input spends no quota.
  if (typeof provider.validateInput === 'function') {
    try {
      provider.validateInput(input);
    } catch (error) {
      throw toProviderTranslationError(error);
    }
  }

  // Count the input characters against the provider's budget BEFORE the provider call.
  // The mock provider makes no external calls, so it does not use the budget.
  if (!provider.isMock) {
    const quotaStore = getQuotaStore(provider, { usageStore, dailyUsageStore });
    try {
      await quotaStore.reserve(input.text.length);
    } catch (error) {
      if (error instanceof QuotaExceededError) {
        const message =
          provider.quotaPeriod === 'daily'
            ? 'Daily translation limit reached. Please try again after the daily reset.'
            : 'Monthly translation limit reached. Please try again after the monthly reset.';
        throw new TranslationError(429, 'QUOTA_EXCEEDED', message);
      }
      throw error;
    }
  }

  let result;
  try {
    result = await provider.translate(input);
  } catch (error) {
    throw toProviderTranslationError(error);
  }

  if (!result || typeof result.translatedText !== 'string' || result.translatedText.trim().length === 0) {
    throw new TranslationError(
      502,
      'BAD_PROVIDER_RESPONSE',
      'Translation service returned an unexpected result.'
    );
  }

  return {
    translatedText: result.translatedText,
    detectedSource: result.detectedSource || input.source || 'en',
    target: result.target || input.target,
    provider: provider.name,
    isMock: Boolean(provider.isMock),
    notice: provider.isMock
      ? 'Mock provider: this is not a real translation. The text is only marked.'
      : null,
  };
}
