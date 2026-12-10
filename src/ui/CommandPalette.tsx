import { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';

export interface PaletteAction {
  id: string;
  label: string;
  group: string;
  shortcut?: string;
  keywords?: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  actions: PaletteAction[];
  onClose: () => void;
}

export function CommandPalette({ open, actions, onClose }: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter((a) => {
      const hay = `${a.label} ${a.group} ${a.keywords ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [actions, query]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setSelectedIndex(0);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  if (!open) return null;

  const clampedIndex = filtered.length > 0 ? Math.min(selectedIndex, filtered.length - 1) : 0;

  const runSelected = () => {
    const item = filtered[clampedIndex];
    if (!item) return;
    onClose();
    item.run();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 hidden items-start justify-center bg-black/25 px-4 pt-[14vh] md:flex"
    >
      <div className="w-full max-w-[460px] overflow-hidden rounded-lg border border-[#cfd3cd] bg-[#f7f8f6] dark:border-[#43494d] dark:bg-[#2c3033]">
        <div className="flex items-center gap-2.5 border-b border-[#dcdfda] px-3.5 dark:border-[#3d4347]">
          <Search className="h-4 w-4 shrink-0 text-[#5c625f] dark:text-[#989e9b]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIndex((i) => (filtered.length > 0 ? (i + 1) % filtered.length : 0));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIndex((i) =>
                  filtered.length > 0 ? (i - 1 + filtered.length) % filtered.length : 0,
                );
              } else if (e.key === 'Enter') {
                e.preventDefault();
                runSelected();
              }
            }}
            placeholder="Search actions…"
            aria-label="Search actions"
            className="h-11 w-full bg-transparent text-sm text-[#1c1f1e] placeholder:text-[#7c827e] focus:outline-none dark:text-[#ecefeb] dark:placeholder:text-[#868d8a]"
          />
          <kbd className="rounded border border-[#cfd3cd] bg-[#ebece9] px-1.5 py-0.5 font-mono text-[10px] text-[#5c625f] dark:border-[#495055] dark:bg-[#32373b] dark:text-[#989e9b]">
            Esc
          </kbd>
        </div>

        <div role="listbox" className="bench-scroll max-h-[340px] overflow-y-auto py-1.5">
          {filtered.length === 0 ? (
            <p className="px-4 py-6 text-center text-xs text-[#5c625f] dark:text-[#989e9b]">
              No matching actions
            </p>
          ) : (
            filtered.map((action, index) => {
              const active = index === clampedIndex;
              return (
                <button
                  key={action.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onMouseEnter={() => setSelectedIndex(index)}
                  onClick={() => {
                    onClose();
                    action.run();
                  }}
                  className={`flex w-full items-center justify-between gap-3 px-3.5 py-2 text-left text-xs transition-colors ${
                    active
                      ? 'bg-[#e5efee] text-[#1c1f1e] dark:bg-[#263435] dark:text-[#ecefeb]'
                      : 'text-[#1c1f1e] hover:bg-[#e7e9e5] dark:text-[#ecefeb] dark:hover:bg-[#363c40]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-medium">{action.label}</span>
                    <span className="shrink-0 text-[11px] text-[#5c625f] dark:text-[#989e9b]">
                      {action.group}
                    </span>
                  </div>
                  {action.shortcut && (
                    <kbd className="shrink-0 rounded border border-[#cfd3cd] bg-[#ebece9] px-1.5 py-0.5 font-mono text-[10px] text-[#464c49] dark:border-[#495055] dark:bg-[#32373b] dark:text-[#b4bcba]">
                      {action.shortcut}
                    </kbd>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
