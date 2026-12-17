// Small helper for the empty, loading and error states of the output panel.
export default function Message({ type = 'info', children }) {
  if (type === 'loading') {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-sm text-slate-500" role="status">
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-indigo-500 border-t-transparent" />
        <span>{children}</span>
      </div>
    );
  }

  if (type === 'error') {
    return (
      <div
        role="alert"
        className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="mt-0.5 h-4 w-4 shrink-0">
          <circle cx="12" cy="12" r="9" />
          <path strokeLinecap="round" d="M12 8v4m0 4h.01" />
        </svg>
        <span>{children}</span>
      </div>
    );
  }

  return <div className="flex h-full items-center justify-center text-sm text-slate-400">{children}</div>;
}
