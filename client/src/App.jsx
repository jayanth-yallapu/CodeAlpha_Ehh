import { useEffect, useState } from 'react';
import LanguageSelect from './components/LanguageSelect.jsx';
import TextInput from './components/TextInput.jsx';
import SwapButton from './components/SwapButton.jsx';
import TranslationOutput from './components/TranslationOutput.jsx';
import RecentTranslations from './components/RecentTranslations.jsx';
import { LANGUAGES, MAX_TEXT_LENGTH, utf8ByteLength } from './constants/languages.js';
import { useTranslate } from './hooks/useTranslate.js';
import { getHealth } from './services/translateApi.js';

const HISTORY_KEY = 'translator-history-v1';
const HISTORY_LIMIT = 5;

function loadHistory() {
  try {
    const raw = JSON.parse(localStorage.getItem(HISTORY_KEY));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [source, setSource] = useState('auto');
  const [target, setTarget] = useState('es');
  const [inputText, setInputText] = useState('');
  const [history, setHistory] = useState(loadHistory);
  const [providerInfo, setProviderInfo] = useState(undefined);

  const { translatedText, detectedSource, meta, error, isLoading, translate, reset, restore } =
    useTranslate();

  // Ask the backend which provider is active (for the mock banner).
  useEffect(() => {
    let active = true;
    getHealth().then((info) => {
      if (active) setProviderInfo(info);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
    } catch {
      // Storage can be full or blocked. History is optional.
    }
  }, [history]);

  const maxUtf8Bytes = providerInfo?.limits?.maxUtf8Bytes ?? null;
  const byteLength = utf8ByteLength(inputText);
  const overByteLimit = maxUtf8Bytes !== null && byteLength > maxUtf8Bytes;

  const canTranslate =
    inputText.trim().length > 0 && inputText.length <= MAX_TEXT_LENGTH && !overByteLimit && !isLoading;

  async function handleTranslate() {
    if (!canTranslate) return;

    const result = await translate({ text: inputText, source, target });
    if (!result) return;

    const item = {
      id: Date.now(),
      text: inputText.trim(),
      translatedText: result.translatedText,
      detectedSource: result.detectedSource,
      target: result.target,
      provider: result.provider,
      isMock: result.isMock,
      notice: result.notice,
    };
    setHistory((prev) => [item, ...prev].slice(0, HISTORY_LIMIT));
  }

  function handleSourceChange(value) {
    if (value !== 'auto' && value === target) {
      setTarget(source === 'auto' ? 'en' : source);
    }
    setSource(value);
    reset();
  }

  function handleTargetChange(value) {
    if (value === source) {
      setSource(target);
    }
    setTarget(value);
    reset();
  }

  function handleSwap() {
    if (source === 'auto' || isLoading) return;
    setSource(target);
    setTarget(source);
    if (translatedText) setInputText(translatedText);
    reset();
  }

  function handleClear() {
    setInputText('');
    reset();
  }

  function handleSelectHistory(item) {
    setInputText(item.text);
    setSource(item.detectedSource || 'auto');
    setTarget(item.target);
    restore(item);
  }

  const hasResult = Boolean(translatedText) && !isLoading && !error;

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-100 via-slate-50 to-indigo-50/50 text-slate-900">
      <div className="mx-auto max-w-4xl px-4 py-8 sm:py-12">
        {/* Header */}
        <header className="mb-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div
              className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-md shadow-indigo-200"
              aria-hidden="true"
            >
              <span className="text-lg font-black tracking-tight">!?</span>
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-slate-900">Ehh!?</h1>
              <p className="text-sm text-slate-500">Language translator</p>
            </div>
          </div>
          {providerInfo?.provider && (
            <span
              className={`rounded-full px-3 py-1 text-xs font-semibold ${
                providerInfo.isMock
                  ? 'bg-amber-100 text-amber-800 ring-1 ring-amber-200'
                  : 'bg-emerald-100 text-emerald-800 ring-1 ring-emerald-200'
              }`}
            >
              Provider: {providerInfo.provider}
              {providerInfo.isMock ? ' (mock)' : ''}
            </span>
          )}
        </header>

        {/* Status banners */}
        {providerInfo === null && (
          <div
            role="alert"
            className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
          >
            Cannot reach the backend proxy. Start the server with <code className="font-mono">npm run dev</code> in the
            server folder.
          </div>
        )}
        {providerInfo?.isMock && (
          <div className="mb-4 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <span className="mt-0.5 text-base leading-none">!</span>
            <p>
              <strong>Mock mode.</strong> Translations are not real. The backend uses the mock provider and only marks
              the input text. Connect a real provider on the server later. The front end does not change.
            </p>
          </div>
        )}

        {/* Translator card */}
        <main className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl shadow-slate-200/60">
          <div className="grid grid-cols-1 items-end gap-3 p-4 sm:grid-cols-[1fr_auto_1fr]">
            <LanguageSelect
              id="source-language"
              label="From"
              value={source}
              onChange={handleSourceChange}
              languages={LANGUAGES}
              includeAuto
              disabled={isLoading}
            />
            <SwapButton
              onSwap={handleSwap}
              disabled={source === 'auto' || isLoading}
            />
            <LanguageSelect
              id="target-language"
              label="To"
              value={target}
              onChange={handleTargetChange}
              languages={LANGUAGES.filter((lang) => lang.code !== source)}
              disabled={isLoading}
            />
          </div>

          <div className="grid grid-cols-1 divide-y divide-slate-200 border-t border-slate-200 md:grid-cols-2 md:divide-x md:divide-y-0">
            <TextInput
              value={inputText}
              onChange={setInputText}
              onClear={handleClear}
              onSubmit={handleTranslate}
              maxLength={MAX_TEXT_LENGTH}
              maxBytes={maxUtf8Bytes}
              byteLength={byteLength}
              disabled={isLoading}
            />
            <TranslationOutput
              text={translatedText}
              isLoading={isLoading}
              error={error}
              detectedSource={detectedSource}
              target={target}
              meta={meta}
            />
          </div>

          <div className="flex flex-col-reverse items-stretch gap-3 border-t border-slate-200 bg-slate-50/70 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-slate-500">
              {source === 'auto'
                ? 'The source language is detected by the backend.'
                : `Translate from ${source} to ${target}.`}
            </p>
            <button
              type="button"
              onClick={handleTranslate}
              disabled={!canTranslate}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-6 py-2.5 text-sm font-semibold text-white shadow-md shadow-indigo-200 transition hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:ring-offset-2 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-500 disabled:shadow-none"
            >
              {isLoading && (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
              )}
              {isLoading ? 'Translating...' : 'Translate'}
            </button>
          </div>
        </main>

        <RecentTranslations
          items={history}
          onSelect={handleSelectHistory}
          onClear={() => setHistory([])}
        />

        <footer className="mt-8 text-center text-xs text-slate-400">
          {providerInfo?.maxTextLength
            ? maxUtf8Bytes !== null
              ? `Limit: ${maxUtf8Bytes} bytes per request (about ${Math.floor(maxUtf8Bytes / 3)} Hindi or Telugu characters). `
              : `Limit: ${providerInfo.maxTextLength} characters per request. `
            : ''}
          {providerInfo?.isMock ? 'Mock provider active. No real translations.' : 'Front end calls /api/translate only.'}
        </footer>
      </div>
    </div>
  );
}
