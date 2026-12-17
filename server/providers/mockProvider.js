// Mock translation provider.
// It does NOT translate. It only marks the text so the app can be built and
// tested without API credentials. Replace it with a real provider later.

const MOCK_DELAY_MS = 250;

// Very small language guess. Enough to exercise the "detect language" flow.
function guessLanguage(text) {
  if (/[\u0900-\u097F]/.test(text)) return 'hi'; // Devanagari script
  if (/[\u0600-\u06FF]/.test(text)) return 'ar'; // Arabic script
  if (/[\u3040-\u30FF]/.test(text)) return 'ja'; // Japanese kana
  if (/[\uAC00-\uD7AF]/.test(text)) return 'ko'; // Korean hangul
  if (/[\u4E00-\u9FFF]/.test(text)) return 'zh'; // Chinese characters
  return 'en';
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const mockProvider = {
  name: 'mock',
  isMock: true,

  async translate({ text, source, target }) {
    const detectedSource = source || guessLanguage(text);

    // A small delay lets the UI show its loading state.
    await wait(MOCK_DELAY_MS);

    return {
      translatedText: `[MOCK ${detectedSource}→${target}] ${text}`,
      detectedSource,
      target,
    };
  },
};

export default mockProvider;
