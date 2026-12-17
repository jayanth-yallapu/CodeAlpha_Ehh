// Microsoft Azure Translator provider (Translator v3.0 REST API).
// Use the Azure Translator F0 free tier ONLY. Never configure a paid tier.
// The API key stays on the server and is sent in a request header, never in a URL.
//
// Required environment variables:
//   AZURE_TRANSLATOR_KEY      - subscription key for the Translator resource
//   AZURE_TRANSLATOR_REGION   - resource region (for example "centralindia")
//   AZURE_TRANSLATOR_ENDPOINT - optional, default https://api.cognitive.microsofttranslator.com

const DEFAULT_ENDPOINT = 'https://api.cognitive.microsofttranslator.com';
const REQUEST_TIMEOUT_MS = 15000;

function notConfigured(message) {
  const error = new Error(message);
  error.code = 'PROVIDER_NOT_CONFIGURED';
  return error;
}

function readConfig() {
  return {
    key: (process.env.AZURE_TRANSLATOR_KEY || '').trim(),
    region: (process.env.AZURE_TRANSLATOR_REGION || '').trim(),
    endpoint: (process.env.AZURE_TRANSLATOR_ENDPOINT || DEFAULT_ENDPOINT).trim().replace(/\/+$/, ''),
  };
}

function assertConfigured() {
  const config = readConfig();

  const missing = [];
  if (!config.key) missing.push('AZURE_TRANSLATOR_KEY');
  if (!config.region) missing.push('AZURE_TRANSLATOR_REGION');
  if (missing.length > 0) {
    throw notConfigured(`Missing environment variable(s): ${missing.join(', ')}`);
  }

  let endpointOk = false;
  try {
    endpointOk = new URL(config.endpoint).protocol === 'https:';
  } catch {
    endpointOk = false;
  }
  if (!endpointOk) {
    throw notConfigured('AZURE_TRANSLATOR_ENDPOINT must be a valid https URL.');
  }

  return config;
}

async function translate({ text, source, target }) {
  const config = assertConfigured();

  const url = new URL(`${config.endpoint}/translate`);
  url.searchParams.set('api-version', '3.0');
  url.searchParams.set('to', target);
  if (source) url.searchParams.set('from', source);

  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Ocp-Apim-Subscription-Key': config.key,
        'Ocp-Apim-Subscription-Region': config.region,
      },
      body: JSON.stringify([{ Text: text }]),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    // Do not include headers or the key in the error message.
    throw new Error(`Microsoft Translator request failed: ${error?.name || 'network error'}`);
  }

  if (!response.ok) {
    let azureCode = '';
    try {
      const errorBody = await response.json();
      azureCode = errorBody?.error?.code || '';
    } catch {
      // Non-JSON error body. Use the status code only.
    }
    throw new Error(`Microsoft Translator returned HTTP ${response.status}${azureCode ? ` (${azureCode})` : ''}`);
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error('Microsoft Translator returned invalid JSON.');
  }

  const first = Array.isArray(data) ? data[0] : null;
  const translation = first?.translations?.[0];
  if (!first || typeof translation?.text !== 'string') {
    throw new Error('Microsoft Translator returned an unexpected response shape.');
  }

  return {
    translatedText: translation.text,
    detectedSource: source || first?.detectedLanguage?.language || 'en',
    target: translation.to || target,
  };
}

const microsoftTranslatorProvider = {
  name: 'microsoft',
  isMock: false,
  assertConfigured,
  translate,
};

export default microsoftTranslatorProvider;
