// Persistent daily character budget for the MyMemory provider.
// MyMemory anonymous usage is limited to about 5,000 characters/day.
// The app default is 4,500 characters/day, leaving a small reserve.
//
// Usage is stored in a JSON file (MYMEMORY_USAGE_FILE). It survives server restarts.
// Concurrent requests are serialized with an in-process lock, and the file is
// replaced atomically (write a temp file, then rename) so it cannot be half-written.
// This design assumes one server process uses one usage file.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { QuotaExceededError } from './usageStore.js';

export const HARD_DAILY_CHAR_BUDGET = 4500;
export const DEFAULT_DAILY_TIME_ZONE = 'UTC';

function normalizeBudget(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 1) return HARD_DAILY_CHAR_BUDGET;
  // Never allow a budget above the hard cap, even if the env value is larger.
  return Math.min(Math.floor(number), HARD_DAILY_CHAR_BUDGET);
}

function normalizeTimeZone(value) {
  const zone = typeof value === 'string' && value.trim() ? value.trim() : DEFAULT_DAILY_TIME_ZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return zone;
  } catch {
    return DEFAULT_DAILY_TIME_ZONE;
  }
}

// Local date (YYYY-MM-DD) of `date` in `timeZone`. This is the daily period key.
export function getDayStart(date, timeZone = DEFAULT_DAILY_TIME_ZONE) {
  const zone = normalizeTimeZone(timeZone);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function createDailyUsageStore({
  filePath,
  dailyBudget = HARD_DAILY_CHAR_BUDGET,
  timeZone = DEFAULT_DAILY_TIME_ZONE,
  now = () => new Date(),
} = {}) {
  if (!filePath) throw new Error('createDailyUsageStore requires a filePath.');

  const budget = normalizeBudget(dailyBudget);
  const zone = normalizeTimeZone(timeZone);

  // Serialize every read-modify-write so concurrent requests cannot overspend.
  let queue = Promise.resolve();

  function withLock(task) {
    const result = queue.then(task);
    queue = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }

  function currentPeriod() {
    return getDayStart(now(), zone);
  }

  async function readState() {
    const periodStart = currentPeriod();
    let raw;
    try {
      raw = await fs.readFile(filePath, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return { periodStart, usedCharacters: 0 };
      throw error;
    }

    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      // Do not reset to zero on a broken file: that could let spending exceed the budget.
      throw new Error(`Usage file is not valid JSON: ${filePath}`);
    }

    const used = Number.isInteger(data?.usedCharacters) && data.usedCharacters >= 0 ? data.usedCharacters : 0;

    // New day: start again at zero.
    if (data?.periodStart !== periodStart) return { periodStart, usedCharacters: 0 };
    return { periodStart, usedCharacters: used };
  }

  async function writeState(state) {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const tempFile = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
    await fs.writeFile(tempFile, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
    await fs.rename(tempFile, filePath);
  }

  function toQuota(state) {
    return {
      dailyCharacters: budget,
      usedCharacters: state.usedCharacters,
      remainingCharacters: Math.max(0, budget - state.usedCharacters),
      periodStart: state.periodStart,
      timeZone: zone,
    };
  }

  // Report the current quota without changing usage.
  function getStatus() {
    return withLock(async () => toQuota(await readState()));
  }

  // Reserve characters BEFORE a provider call. Throws QuotaExceededError if the
  // request would go over the budget. The reservation is saved before returning.
  function reserve(characters) {
    return withLock(async () => {
      if (!Number.isInteger(characters) || characters <= 0) {
        throw new Error('reserve() needs a positive integer character count.');
      }

      const state = await readState();
      const remaining = budget - state.usedCharacters;
      if (characters > remaining) {
        throw new QuotaExceededError(toQuota(state));
      }

      const next = {
        periodStart: state.periodStart,
        usedCharacters: state.usedCharacters + characters,
      };
      await writeState(next);
      return toQuota(next);
    });
  }

  return { getStatus, reserve, filePath };
}

const moduleDir = path.dirname(fileURLToPath(import.meta.url));

function resolveUsageFile() {
  const configured = process.env.MYMEMORY_USAGE_FILE;
  if (!configured) return path.resolve(moduleDir, 'data/mymemory-usage.json');
  return path.resolve(moduleDir, configured);
}

// The shared daily store used by the server. Configuration comes from server/.env.
export const dailyUsageStore = createDailyUsageStore({
  filePath: resolveUsageFile(),
  dailyBudget: process.env.MYMEMORY_DAILY_CHAR_BUDGET,
  timeZone: process.env.MYMEMORY_RESET_TIME_ZONE,
});
