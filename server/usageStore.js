// Persistent monthly character budget for real translation providers.
// The budget protects the Azure Translator F0 free allowance (2,000,000 chars/month).
// The app budget is capped at 1,900,000 chars/month, leaving a 100,000 char reserve.
//
// Usage is stored in a JSON file (USAGE_FILE). It survives server restarts.
// Concurrent requests are serialized with an in-process lock, and the file is
// replaced atomically (write a temp file, then rename) so it cannot be half-written.
// This design assumes one server process uses one usage file.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HARD_MONTHLY_CHAR_BUDGET = 1_900_000;
export const DEFAULT_RESET_DAY = 1;
export const DEFAULT_TIME_ZONE = 'UTC';

export class QuotaExceededError extends Error {
  constructor(quota) {
    super('Translation quota reached.');
    this.name = 'QuotaExceededError';
    this.quota = quota;
  }
}

function normalizeBudget(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 1) return HARD_MONTHLY_CHAR_BUDGET;
  // Never allow a budget above the hard cap, even if the env value is larger.
  return Math.min(Math.floor(number), HARD_MONTHLY_CHAR_BUDGET);
}

function normalizeResetDay(value) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > 31) return DEFAULT_RESET_DAY;
  return number;
}

function normalizeTimeZone(value) {
  const zone = typeof value === 'string' && value.trim() ? value.trim() : DEFAULT_TIME_ZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return zone;
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}

function localDateParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type) => Number(parts.find((part) => part.type === type)?.value);
  return { year: get('year'), month: get('month'), day: get('day') };
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function formatDate(year, month, day) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

// Start date (YYYY-MM-DD) of the usage period that contains `date`.
// Example: resetDay=1, timeZone=UTC -> calendar month start, like Azure's monthly allowance.
// Example: resetDay=15 -> the period starts on the 15th of each month.
export function getPeriodStart(date, resetDay = DEFAULT_RESET_DAY, timeZone = DEFAULT_TIME_ZONE) {
  const day = normalizeResetDay(resetDay);
  const zone = normalizeTimeZone(timeZone);
  const { year, month, day: today } = localDateParts(date, zone);

  const resetThisMonth = Math.min(day, daysInMonth(year, month));
  if (today >= resetThisMonth) return formatDate(year, month, resetThisMonth);

  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  return formatDate(prevYear, prevMonth, Math.min(day, daysInMonth(prevYear, prevMonth)));
}

export function createUsageStore({
  filePath,
  monthlyBudget = HARD_MONTHLY_CHAR_BUDGET,
  resetDay = DEFAULT_RESET_DAY,
  timeZone = DEFAULT_TIME_ZONE,
  now = () => new Date(),
} = {}) {
  if (!filePath) throw new Error('createUsageStore requires a filePath.');

  const budget = normalizeBudget(monthlyBudget);
  const day = normalizeResetDay(resetDay);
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
    return getPeriodStart(now(), day, zone);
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

    // New month (or new billing period): start again at zero.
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
      monthlyCharacters: budget,
      usedCharacters: state.usedCharacters,
      remainingCharacters: Math.max(0, budget - state.usedCharacters),
      periodStart: state.periodStart,
      resetDay: day,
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
  const configured = process.env.USAGE_FILE;
  if (!configured) return path.resolve(moduleDir, 'data/usage.json');
  return path.resolve(moduleDir, configured);
}

// The shared store used by the server. Configuration comes from server/.env.
export const usageStore = createUsageStore({
  filePath: resolveUsageFile(),
  monthlyBudget: process.env.MONTHLY_CHAR_BUDGET,
  resetDay: process.env.BUDGET_RESET_DAY,
  timeZone: process.env.BUDGET_TIME_ZONE,
});
