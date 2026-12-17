export default function SwapButton({ onSwap, disabled }) {
  return (
    <button
      type="button"
      onClick={onSwap}
      disabled={disabled}
      title="Swap languages"
      aria-label="Swap languages"
      className="mb-0.5 flex h-10 w-10 items-center justify-center rounded-full border border-slate-300 bg-white text-slate-600 shadow-sm transition hover:border-indigo-400 hover:text-indigo-600 disabled:cursor-not-allowed disabled:opacity-40"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4">
        <path strokeLinecap="round" strokeLinejoin="round" d="M7 7h11l-3-3m3 3-3 3M17 17H6l3 3m-3-3 3-3" />
      </svg>
    </button>
  );
}
