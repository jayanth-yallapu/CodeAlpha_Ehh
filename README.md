# Ehh!? — Language Translator

A simple translator web app: a React + Vite + Tailwind front end and an Express backend proxy.

**Status:** the app works end to end with three server providers:

- `mock` — development only. Mock results are not real translations.
- `mymemory` — MyMemory Translation Memory API, anonymous access (no account, API key, email, or credit card).
- `microsoft` — Microsoft Azure Translator (v3 API), designed for the **F0 free tier only**.

All provider calls go through the Express backend. There is no paid fallback. If the active provider fails, the request fails with a clear error.

The MyMemory provider was checked with live anonymous requests on 2026-12-17 (see "MyMemory limitations" below). The Azure provider and its monthly budget guard are covered by automated tests with a stubbed Azure endpoint. A live Azure F0 translation still needs a real key (see "Test with real Azure F0" below).

## Structure

```
ehh/
├── client/                       React + Vite + Tailwind (brand: Ehh!?)
│   ├── .env.example              optional VITE_API_BASE_URL template
│   ├── public/favicon.svg        browser tab icon
│   └── src/
│       ├── App.jsx               page, screen state
│       ├── components/           language picker, input, output, swap, message, history
│       ├── hooks/                useTranslate.js (loading, error, result state)
│       ├── services/             translateApi.js (calls /api/translate only)
│       └── constants/            languages.js (language codes and names)
└── server/                       Express proxy
    ├── index.js                  starts the server
    ├── app.js                    routes, rate limit, static files, error handler
    ├── translationService.js     validation, quota guard, provider errors, response shape
    ├── usageStore.js             persistent monthly character budget (Azure)
    ├── dailyUsageStore.js        persistent daily character budget (MyMemory)
    ├── providers/
    │   ├── index.js              provider registry (choose provider here)
    │   ├── mockProvider.js       mock translation (development)
    │   ├── mymemoryProvider.js   MyMemory anonymous provider
    │   └── microsoftTranslatorProvider.js  Azure Translator v3 (F0 only)
    ├── data/                     runtime usage files (gitignored)
    │   ├── usage.json
    │   └── mymemory-usage.json
    └── test/                     node:test tests for providers, quota, API
```

## Run locally

Open two terminals.

Terminal 1, backend:

```bash
cd server
npm install
cp .env.example .env
npm run dev
```

Terminal 2, frontend:

```bash
cd client
npm install
npm run dev
```

Open http://127.0.0.1:5173. Vite forwards `/api` calls to the proxy on port 3001.

## Switch providers

Set `TRANSLATION_PROVIDER` in `server/.env` and restart the server:

| Value       | Provider                                  | Credentials | App quota |
| ----------- | ----------------------------------------- | ----------- | --------- |
| `mock`      | Mock (not real translation)               | None        | Not counted |
| `mymemory`  | MyMemory anonymous                        | None        | Daily character budget |
| `microsoft` | Microsoft Azure Translator F0             | Key + region | Monthly character budget |

The front end does not change. The UI shows the active provider and its mock or real state.

## Use the mock provider (development)

In `server/.env`:

```
TRANSLATION_PROVIDER=mock
```

The UI shows an amber mock banner and a "Mock" badge. Mock requests do not use the character budget.

## Use MyMemory (anonymous)

In `server/.env`:

```
TRANSLATION_PROVIDER=mymemory
```

No account, API key, email, or credit card is used, and no provider credentials are needed. Do not set the `de` email parameter; the app uses anonymous access only.

How the server calls MyMemory:

- `GET https://api.mymemory.translated.net/get?q=<text>&langpair=<source>|<target>`
- When the source is "auto", `langpair` uses `autodetect|<target>`.
- The response is read from `responseData.translatedText`.
- Language codes are validated and normalized. For example, the app code `zh` maps to `zh-CN`.
- MyMemory accepts at most **500 bytes** of UTF-8 text per request. Longer input is rejected with `400 TEXT_TOO_LONG` before any quota is used or any request is sent. The app does not split long text into chunks.
- The front end reads the active provider's limit from `/api/health`. With MyMemory, the input box shows both characters and UTF-8 bytes (for example `167 chars · 501 / 500 bytes`). When the byte limit is exceeded, the translate button is disabled and a red message explains the limit. Hindi and Telugu use 3 bytes per character, so about 166 characters fit in 500 bytes. With Azure or mock, the existing 5,000-character limit stays the same.
- MyMemory often returns errors with HTTP 200 in the body. The server checks `responseStatus`, `quotaFinished`, and error text in `responseDetails`.
- The server rejects a response that is empty, malformed, or equal to the input text. The original text is never shown as a successful translation.
- If MyMemory cannot translate a language pair, the API returns `400 UNSUPPORTED_LANGUAGE_PAIR`.
- If MyMemory's own daily limit is used up, the API returns `429 PROVIDER_QUOTA_EXCEEDED`. This is separate from the app's own `429 QUOTA_EXCEEDED`.
- If MyMemory fails or returns a bad response, the API returns `502 PROVIDER_ERROR`, `502 BAD_PROVIDER_RESPONSE`, or `502 UNTRANSLATED_TEXT`. The app never falls back to Azure or another provider.

### MyMemory daily quota

MyMemory's official usage limits page says free anonymous usage is limited to **5,000 characters per day**. With a valid email (`de` parameter) it is 50,000 characters per day; the app does not use that option. The app default budget is **4,500 characters per day**, which leaves a small reserve below the advertised anonymous limit.

- The server counts the input text length of every MyMemory translation request, including repeated text.
- The count is saved in a JSON file on the server (`MYMEMORY_USAGE_FILE`, default `server/data/mymemory-usage.json`). It does not use browser storage and survives server restarts.
- Before calling MyMemory, the server reserves the characters. If the request would exceed the remaining daily budget, it rejects the request **before** calling MyMemory and returns `429` with error code `QUOTA_EXCEEDED`.
- Concurrent requests are serialized with a lock, and the file is replaced atomically. Two requests cannot spend the same characters.
- The budget is capped at 4,500 even if `MYMEMORY_DAILY_CHAR_BUDGET` is set higher. You can set a lower value for development.
- Input length is counted in JavaScript string units. Emoji and other characters outside the basic range count as two, so the count never undercounts.
- A request that is counted stays counted even if MyMemory then fails, because MyMemory may already have received the characters.
- The local counter does **not** guarantee that MyMemory's shared quota is still available. Anonymous quota is tracked by MyMemory per requester IP and shared with other users of the same IP. If MyMemory reports its quota is used up, the API returns `PROVIDER_QUOTA_EXCEEDED`.

Daily reset:

- By default, usage resets at 00:00 UTC every day. Set `MYMEMORY_RESET_TIME_ZONE` to any IANA time zone name (for example `Asia/Kolkata`) to reset at midnight in that zone.
- The reset is a new local date key (`YYYY-MM-DD`). When the date changes, usage starts again at zero.
- With `MYMEMORY_USAGE_FILE` in production, use a persistent disk (or volume) so the counter is not lost when the server restarts or redeploys. Use one server process per usage file.

### MyMemory configuration

| Variable                     | Default                                  | Meaning                                      |
| ---------------------------- | ---------------------------------------- | -------------------------------------------- |
| `TRANSLATION_PROVIDER`       | `mock`                                   | Set to `mymemory` to use MyMemory            |
| `MYMEMORY_DAILY_CHAR_BUDGET` | `4500`                                   | Daily app budget (hard cap 4,500 characters) |
| `MYMEMORY_RESET_TIME_ZONE`   | `UTC`                                    | Time zone for the daily reset                |
| `MYMEMORY_USAGE_FILE`        | `data/mymemory-usage.json` (inside `server/`) | Persistent daily usage file             |

### MyMemory limitations

- MyMemory is a translation memory plus machine translation, not a dedicated neural translator. Quality is uneven. Short or common phrases can return an unrelated memory match, a low-quality translation, or a placeholder. An HTTP 200 response with a parsed `translatedText` only means the API call worked; it does not mean the translation is correct.
- **Live check on 2026-12-17:** direct requests to MyMemory succeeded for `en→hi`, `hi→en`, `en→te`, `te→en`, auto-detect `hi→en`, `en→es`, `en→zh` (`zh-CN`), and `en→ar`. All returned a parsed translation. Quality was poor for some short test phrases: `en→hi` returned an unrelated memory segment, `en→te` returned an unrelated sentence, and `en→ar` returned a bracketed placeholder. Treat short-phrase output with care.
- MyMemory accepts many ISO/RFC3066 codes, but some pairs have little or no content. Unsupported pairs are reported honestly as `UNSUPPORTED_LANGUAGE_PAIR`.
- Only the 500-byte request limit is enforced. Text longer than 500 UTF-8 bytes is rejected, not split.
- Only the language codes in the app list are mapped and accepted (`en`, `hi`, `bn`, `mr`, `ta`, `te`, `gu`, `pa`, `ur`, `es`, `fr`, `de`, `it`, `pt`, `ru`, `ar`, `ja`, `ko`, `zh`, `tr`, `nl`, `pl`, `vi`, `th`, `id`).
- Auto-detect relies on MyMemory's response (`detectedLanguage` or the first match `source`). If MyMemory gives no detected language, the server reports `en` as a fallback.
- Automated tests use a stubbed MyMemory endpoint. They do not consume real API quota.

## Use Azure Translator F0

1. In the Azure portal, create a **Translator** resource and choose the **F0** pricing tier. Do not choose S0 or any paid tier.
2. Copy the key and the resource region.
3. Set these values in `server/.env` (never in `client/`, never in Git):

```
TRANSLATION_PROVIDER=microsoft
AZURE_TRANSLATOR_KEY=your-key-here
AZURE_TRANSLATOR_REGION=your-region-here
AZURE_TRANSLATOR_ENDPOINT=https://api.cognitive.microsofttranslator.com
```

4. Restart the server. The request goes to `POST {AZURE_TRANSLATOR_ENDPOINT}/translate?api-version=3.0`. The key is sent in the `Ocp-Apim-Subscription-Key` header, not in the URL, and is never logged or sent to the browser.
5. If credentials are missing, the API returns `503 PROVIDER_NOT_CONFIGURED` and spends no quota.

There is no paid fallback. If Azure fails, the API returns `502 PROVIDER_ERROR`. If the budget is used up, the API returns `429 QUOTA_EXCEEDED`. The app never upgrades or switches to a paid tier.

### Test with real Azure F0

After you add real credentials to `server/.env` and start the server:

```bash
curl -s http://127.0.0.1:3001/api/usage
curl -s -X POST http://127.0.0.1:3001/api/translate \
  -H "Content-Type: application/json" \
  -d '{"text":"Hello","source":"en","target":"es"}'
```

The first call should return `translatedText: "Hola"` with `provider: "microsoft"` and `isMock: false`. Then check `/api/usage` again: `usedCharacters` should have grown by the input length.

### Azure monthly character budget (cost protection)

Azure Translator F0 gives 2,000,000 characters per month for free. The app budget is **1,900,000 characters per month**, which keeps a 100,000 character reserve below the free allowance.

How it works:

- The server counts the input text length of every real translation request, including repeated text.
- The count is saved to a JSON file on the server (`USAGE_FILE`, default `server/data/usage.json`). It does not use browser storage and it survives server restarts.
- Before calling Microsoft, the server reserves the characters. If the request would exceed the remaining budget, it rejects the request **before** any Azure call and returns `429` with error code `QUOTA_EXCEEDED`.
- Concurrent requests are serialized with a lock, and the file is replaced atomically. Two requests cannot spend the same characters.
- The budget is capped at 1,900,000 even if `MONTHLY_CHAR_BUDGET` is set higher. You can set a lower value for development.
- Input length is counted in JavaScript string units. Emoji and other characters outside the basic range count as two, so the count never undercounts.
- A request that is counted stays counted even if Azure then fails, because Azure may already have received the characters.
- The mock provider is not counted.

### Azure configuration

| Variable               | Default                                  | Meaning                                  |
| ---------------------- | ---------------------------------------- | ---------------------------------------- |
| `MONTHLY_CHAR_BUDGET`  | `1900000`                                | App budget per period (hard cap 1,900,000) |
| `BUDGET_RESET_DAY`     | `1`                                      | Day of month when usage resets (1–31)    |
| `BUDGET_TIME_ZONE`     | `UTC`                                    | Time zone used to decide the reset day   |
| `USAGE_FILE`           | `data/usage.json` (inside `server/`)     | Persistent usage file                    |

### Monthly reset and the Azure billing period

- With the defaults (`BUDGET_RESET_DAY=1`, `BUDGET_TIME_ZONE=UTC`), usage resets at 00:00 UTC on the 1st of each month. This matches Microsoft's calendar-month free allowance.
- Azure billing periods can start on a different day for some accounts. If your Azure billing period starts on another day, set `BUDGET_RESET_DAY` to that day (1–31). Example: `BUDGET_RESET_DAY=15` resets usage at the start of day 15 each month.
- When in doubt, use day 1, or a **later** day than Azure's reset day. A later reset is conservative: the app never gets a fresh budget before Azure does.
- With `USAGE_FILE` in production, use a persistent disk (or volume) so the counter is not lost when the server restarts or redeploys. Use one server process per usage file.

## API

### `GET /api/health`

```json
{
  "status": "ok",
  "provider": "mymemory",
  "isMock": false,
  "maxTextLength": 5000,
  "limits": { "maxCharacters": 5000, "maxUtf8Bytes": 500 },
  "availableProviders": ["mock", "microsoft", "mymemory"],
  "quota": {
    "dailyCharacters": 4500,
    "usedCharacters": 123,
    "remainingCharacters": 4377,
    "periodStart": "2026-12-17",
    "timeZone": "UTC"
  }
}
```

When the active provider is `microsoft` (or `mock`), `quota` has the monthly fields (`monthlyCharacters`, `resetDay`) and `limits.maxUtf8Bytes` is `null`. The 5,000-character limit (`maxTextLength` / `limits.maxCharacters`) stays the same for all providers.

### `GET /api/usage`

Reports the active provider's remaining application quota. No credentials are included.

MyMemory (daily):

```json
{
  "provider": "mymemory",
  "isMock": false,
  "quota": {
    "dailyCharacters": 4500,
    "usedCharacters": 123,
    "remainingCharacters": 4377,
    "periodStart": "2026-12-17",
    "timeZone": "UTC"
  }
}
```

Azure (monthly):

```json
{
  "provider": "microsoft",
  "isMock": false,
  "quota": {
    "monthlyCharacters": 1900000,
    "usedCharacters": 123,
    "remainingCharacters": 1899877,
    "periodStart": "2026-12-01",
    "resetDay": 1,
    "timeZone": "UTC"
  }
}
```

### `POST /api/translate`

Request:

```json
{ "text": "Hello", "source": "en", "target": "hi" }
```

`source` is optional. Leave it out to detect the source language.

Success response:

```json
{
  "translatedText": "नमस्ते",
  "detectedSource": "en",
  "target": "hi",
  "provider": "mymemory",
  "isMock": false,
  "notice": null
}
```

The first three fields are always present. Error response:

```json
{ "error": { "code": "EMPTY_TEXT", "message": "Please enter some text to translate." } }
```

Error codes include `EMPTY_TEXT`, `TEXT_TOO_LONG`, `INVALID_TARGET`, `INVALID_SOURCE`, `INVALID_REQUEST`, `INVALID_JSON`, `BODY_TOO_LARGE`, `RATE_LIMITED`, `QUOTA_EXCEEDED` (429, active provider's app budget), `PROVIDER_QUOTA_EXCEEDED` (429, MyMemory's own limit), `UNSUPPORTED_LANGUAGE_PAIR` (400), `PROVIDER_NOT_CONFIGURED` (503), `PROVIDER_ERROR` (502), `BAD_PROVIDER_RESPONSE` (502), `UNTRANSLATED_TEXT` (502), `NOT_FOUND`, `INTERNAL_ERROR`.

## Limits and checks

- Text must be 1 to 5000 characters. The UI and the server both check this for every provider.
- MyMemory also limits each request to 500 UTF-8 bytes. The server checks this before quota reservation when MyMemory is active. The UI checks the same byte limit and shows the byte count plus a clear warning when the text is too long.
- Server rate limit: 30 requests per minute per IP (in memory).
- Request body limit: 20 KB.

## Tests

```bash
cd server
npm test
```

The tests use Node's built-in test runner. External HTTP requests are stubbed; tests do not use real API quota. They cover:

- MyMemory English ↔ Hindi and English ↔ Telugu requests and response shape
- automatic source detection (`autodetect`) and detected-language parsing
- language code normalization (`zh` → `zh-CN`)
- unsupported pairs, invalid input, and oversized input (including 500-byte UTF-8 boundary tests for Hindi, Telugu, mixed-script, and emoji text)
- provider-aware `/api/health` limits (MyMemory 500 bytes; Azure and mock keep 5,000 characters)
- daily app quota exhaustion, concurrent reservations, persistence across restarts, daily reset with time zones, and the 4,500 hard cap
- provider-side quota exhaustion (`PROVIDER_QUOTA_EXCEEDED`)
- network failures, malformed responses, and untranslated original text
- `/api/health` and `/api/usage` without credentials
- existing Azure provider tests (request format, monthly quota, restart, reset, missing credentials)
- existing mock provider tests (no quota used)

## Deploy

Single service: run `npm run build` in `client/`. The server serves `client/dist` and `/api/translate` from one origin. Set environment variables in the hosting dashboard: `TRANSLATION_PROVIDER`, the MyMemory variables (`MYMEMORY_DAILY_CHAR_BUDGET`, `MYMEMORY_RESET_TIME_ZONE`, `MYMEMORY_USAGE_FILE`), the Azure variables (`AZURE_TRANSLATOR_KEY`, `AZURE_TRANSLATOR_REGION`, `AZURE_TRANSLATOR_ENDPOINT`, `MONTHLY_CHAR_BUDGET`, `BUDGET_RESET_DAY`, `BUDGET_TIME_ZONE`, `USAGE_FILE`), and the port if the host asks for it (`PORT` is used when `API_PORT` is not set). Attach a persistent disk for the usage files and run a single server instance.
