import { useCallback, useRef, useState } from 'react';
import { translate as translateRequest } from '../services/translateApi.js';

// Holds the translation state: result, loading, error, provider info.
// App.jsx stays simple because all of this lives in one place.
export function useTranslate() {
  const [translatedText, setTranslatedText] = useState('');
  const [detectedSource, setDetectedSource] = useState('');
  const [meta, setMeta] = useState(null);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const controllerRef = useRef(null);

  const translate = useCallback(async ({ text, source, target }) => {
    // Cancel an older request if the user translates again quickly.
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    setIsLoading(true);
    setError('');
    setTranslatedText('');
    setDetectedSource('');
    setMeta(null);

    try {
      const result = await translateRequest(
        { text, source: source === 'auto' ? undefined : source, target },
        { signal: controller.signal }
      );

      setTranslatedText(result.translatedText);
      setDetectedSource(result.detectedSource);
      setMeta({ provider: result.provider, isMock: result.isMock, notice: result.notice });
      return result;
    } catch (err) {
      if (err.name === 'AbortError') return null;
      setError(err.message || 'Translation failed. Please try again.');
      return null;
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        setIsLoading(false);
      }
    }
  }, []);

  const reset = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setIsLoading(false);
    setTranslatedText('');
    setDetectedSource('');
    setMeta(null);
    setError('');
  }, []);

  // Put an old translation back on screen (used by recent translations).
  const restore = useCallback((item) => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setIsLoading(false);
    setError('');
    setTranslatedText(item.translatedText);
    setDetectedSource(item.detectedSource);
    setMeta({ provider: item.provider, isMock: item.isMock, notice: item.notice });
  }, []);

  return { translatedText, detectedSource, meta, error, isLoading, translate, reset, restore };
}
