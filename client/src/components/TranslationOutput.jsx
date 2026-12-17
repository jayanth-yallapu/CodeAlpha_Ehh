import { useEffect, useState } from 'react';
import Message from './Message.jsx';
import { languageName } from '../constants/languages.js';

export default function TranslationOutput({
  text,
  isLoading,
  error,
  detectedSource,
  target,
  meta,
}) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setCopied(false);
  }, [text]);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  const hasText = Boolean(text) && !isLoading && !error;

  return (
    <div className="flex flex-col">
      <div className="flex min-h-10 items-center justify-between px-4 pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Translation</span>
          {detectedSource && !isLoading && (
            <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
              Detected: {languageName(detectedSource)}
            </span>
          )}
          {meta?.isMock && hasText && (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
              Mock
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={handleCopy}
          disabled={!hasText}
          className="rounded-md px-2 py-1 text-xs font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {copied ? 'Copied!' : 'Copy'}
        </button>
      </div>

      <div className="min-h-[200px] flex-1 px-4 py-3 text-base leading-relaxed">
        {isLoading && <Message type="loading">Translating...</Message>}
        {!isLoading && error && <Message type="error">{error}</Message>}
        {!isLoading && !error && !text && (
          <Message type="info">The translation will appear here.</Message>
        )}
        {hasText && (
          <p className="whitespace-pre-wrap break-words text-slate-800" lang={target}>
            {text}
          </p>
        )}
      </div>

      {meta?.isMock && hasText && (
        <div className="mx-4 mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {meta.notice || 'Mock provider: this is not a real translation.'}
        </div>
      )}

      <div className="flex items-center justify-between border-t border-slate-100 px-4 py-2 text-xs text-slate-400">
        <span>{target ? `Target: ${languageName(target)}` : ''}</span>
        {meta?.provider && <span>Provider: {meta.provider}</span>}
      </div>
    </div>
  );
}
