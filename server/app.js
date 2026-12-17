import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  translateText,
  validateTranslateRequest,
  getQuotaStore,
  TranslationError,
  MAX_TEXT_LENGTH,
} from './translationService.js';
import { getActiveProvider, listProviderNames } from './providers/index.js';
import { usageStore as defaultUsageStore } from './usageStore.js';
import { dailyUsageStore as defaultDailyUsageStore } from './dailyUsageStore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createApp({
  usageStore = defaultUsageStore,
  dailyUsageStore = defaultDailyUsageStore,
} = {}) {
  // Simple in-memory rate limit: 30 requests per minute per IP.
  const RATE_LIMIT = 30;
  const RATE_WINDOW_MS = 60 * 1000;
  const hits = new Map();

  function isRateLimited(ip) {
    const now = Date.now();
    const recent = (hits.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS);
    if (recent.length >= RATE_LIMIT) {
      hits.set(ip, recent);
      return true;
    }
    recent.push(now);
    hits.set(ip, recent);
    return false;
  }

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '20kb' }));

  app.get('/api/health', async (req, res) => {
    const provider = getActiveProvider();
    const quota = await getQuotaStore(provider, { usageStore, dailyUsageStore }).getStatus();
    res.json({
      status: 'ok',
      provider: provider.name,
      isMock: Boolean(provider.isMock),
      maxTextLength: MAX_TEXT_LENGTH,
      limits: {
        maxCharacters: MAX_TEXT_LENGTH,
        maxUtf8Bytes: provider.limits?.maxUtf8Bytes ?? null,
      },
      availableProviders: listProviderNames(),
      quota,
    });
  });

  // Quota endpoint: reports remaining application budget. No credentials are included.
  app.get('/api/usage', async (req, res) => {
    const provider = getActiveProvider();
    const quota = await getQuotaStore(provider, { usageStore, dailyUsageStore }).getStatus();
    res.json({
      provider: provider.name,
      isMock: Boolean(provider.isMock),
      quota,
    });
  });

  app.post('/api/translate', async (req, res, next) => {
    const started = Date.now();

    try {
      if (isRateLimited(req.ip)) {
        throw new TranslationError(429, 'RATE_LIMITED', 'Too many requests. Please wait and try again.');
      }

      const input = validateTranslateRequest(req.body);
      const result = await translateText(input, { usageStore, dailyUsageStore });

      // Log only basic facts. Never log the text or credentials.
      console.log(
        `[translate] provider=${result.provider} chars=${input.text.length} status=200 ms=${Date.now() - started}`
      );

      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  // Unknown API routes return JSON instead of HTML.
  app.use('/api', (req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'API route not found.' } });
  });

  // Serve the built frontend, if it exists (single-service deployment).
  const distDir = path.resolve(__dirname, '../client/dist');
  if (fs.existsSync(path.join(distDir, 'index.html'))) {
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.method === 'GET' && !req.path.startsWith('/api')) {
        return res.sendFile(path.join(distDir, 'index.html'));
      }
      next();
    });
  }

  // JSON body parse errors (for example, broken JSON or body too large).
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body is not valid JSON.' } });
    }
    if (err.type === 'entity.too.large') {
      return res.status(413).json({ error: { code: 'BODY_TOO_LARGE', message: 'Request body is too large.' } });
    }
    next(err);
  });

  // One error handler for the whole API.
  app.use((err, req, res, next) => {
    if (err instanceof TranslationError) {
      if (err.status >= 500 || err.code === 'QUOTA_EXCEEDED') {
        console.error(`[translate] error code=${err.code}`, err.detail || err.message);
      }
      return res.status(err.status).json({ error: { code: err.code, message: err.message } });
    }

    console.error('[server] unexpected error', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Something went wrong. Please try again.' },
    });
  });

  return app;
}
