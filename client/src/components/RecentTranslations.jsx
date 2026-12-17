import { languageName } from '../constants/languages.js';

export default function RecentTranslations({ items, onSelect, onClear }) {
  if (items.length === 0) return null;

  return (
    <section className="mt-6">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-slate-600">Recent translations</h2>
        <button
          type="button"
          onClick={onClear}
          className="rounded-md px-2 py-1 text-xs font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-700"
        >
          Clear history
        </button>
      </div>
      <ul className="space-y-2">
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              onClick={() => onSelect(item)}
              className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-left shadow-sm transition hover:border-indigo-300 hover:bg-indigo-50/40"
            >
              <div className="flex items-center gap-2 text-[11px] font-medium text-slate-500">
                <span>
                  {languageName(item.detectedSource)} → {languageName(item.target)}
                </span>
                {item.isMock && (
                  <span className="rounded-full bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-800">Mock</span>
                )}
              </div>
              <p className="mt-1 truncate text-sm text-slate-800">{item.text}</p>
              <p className="truncate text-sm text-slate-500">{item.translatedText}</p>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
