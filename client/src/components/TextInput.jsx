export default function TextInput({
  value,
  onChange,
  onClear,
  onSubmit,
  maxLength,
  maxBytes = null,
  byteLength = null,
  disabled = false,
}) {
  const atLimit = value.length >= maxLength;
  const bytes = byteLength ?? (maxBytes !== null ? new TextEncoder().encode(value).length : null);
  const overBytes = maxBytes !== null && bytes > maxBytes;
  const approxChars = maxBytes !== null ? Math.floor(maxBytes / 3) : null;

  function handleKeyDown(event) {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      onSubmit?.();
    }
  }

  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between px-4 pt-3">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Text to translate</span>
        <button
          type="button"
          onClick={onClear}
          disabled={!value || disabled}
          className="rounded-md px-2 py-1 text-xs font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Clear
        </button>
      </div>

      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
        maxLength={maxLength}
        disabled={disabled}
        placeholder="Type text here..."
        rows={8}
        aria-label="Text to translate"
        aria-invalid={overBytes}
        className="min-h-[200px] w-full resize-y bg-transparent px-4 py-3 text-base leading-relaxed text-slate-800 outline-none placeholder:text-slate-400 disabled:opacity-60"
      />

      {overBytes && (
        <p role="alert" className="px-4 pb-2 text-xs text-red-600">
          Text is too long for this provider: {bytes} bytes used, limit {maxBytes} bytes. Hindi and Telugu text uses
          3 bytes per character, so the limit is about {approxChars} characters.
        </p>
      )}

      <div className="flex items-center justify-between border-t border-slate-100 px-4 py-2 text-xs">
        <span className="text-slate-400">Ctrl + Enter to translate</span>
        {maxBytes !== null ? (
          <span className={overBytes ? 'font-semibold text-red-600' : 'text-slate-400'}>
            {value.length} chars · {bytes} / {maxBytes} bytes
          </span>
        ) : (
          <span className={atLimit ? 'font-semibold text-red-600' : 'text-slate-400'}>
            {value.length} / {maxLength}
          </span>
        )}
      </div>
    </div>
  );
}
