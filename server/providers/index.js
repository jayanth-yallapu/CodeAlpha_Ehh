// Provider registry.
// To add a provider:
//   1. Create a new file in this folder (for example microsoftTranslatorProvider.js).
//   2. It must export an object with: name, isMock, and
//      async translate({ text, source, target }) that returns
//      { translatedText, detectedSource, target }.
//      A real provider can also export assertConfigured() to check its credentials.
//   3. Add it to the `providers` map below.
//   4. Set TRANSLATION_PROVIDER in server/.env.
// The frontend does not change.

import mockProvider from './mockProvider.js';
import microsoftTranslatorProvider from './microsoftTranslatorProvider.js';
import mymemoryProvider from './mymemoryProvider.js';

const providers = {
  mock: mockProvider,
  microsoft: microsoftTranslatorProvider,
  mymemory: mymemoryProvider,
};

export function getActiveName() {
  return process.env.TRANSLATION_PROVIDER || 'mock';
}

export function getActiveProvider() {
  const activeName = getActiveName();
  const provider = providers[activeName];
  if (!provider) {
    throw new Error(
      `Unknown TRANSLATION_PROVIDER "${activeName}". Known providers: ${Object.keys(providers).join(', ')}`
    );
  }
  return provider;
}

export function listProviderNames() {
  return Object.keys(providers);
}
