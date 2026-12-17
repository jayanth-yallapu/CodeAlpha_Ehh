// The only front-end file that talks to the backend.
// It calls our own /api/translate proxy. It never holds an API key.
// The provider (mock, Google, ...) is chosen on the server, not here.

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

export async function translate({ text, source, target }, { signal } = {}) {
  let response;

  try {
    response = await fetch(`${API_BASE}/api/translate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, source, target }),
      signal,
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new Error('Cannot reach the translation server. Check your connection and try again.');
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    // Non-JSON response. Use the generic message below.
  }

  if (!response.ok) {
    throw new Error(data?.error?.message || 'Translation failed. Please try again.');
  }

  return {
    translatedText: data.translatedText,
    detectedSource: data.detectedSource,
    target: data.target,
    provider: data.provider,
    isMock: Boolean(data.isMock),
    notice: data.notice || null,
  };
}

// Ask the proxy which provider is active, so the UI can show a mock banner.
export async function getHealth() {
  try {
    const response = await fetch(`${API_BASE}/api/health`);
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}
