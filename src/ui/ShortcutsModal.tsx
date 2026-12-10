import { useEffect } from 'react';
import { X } from 'lucide-react';

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

interface ShortcutRow {
  label: string;
  keys: string[];
}

const SHORTCUT_GROUPS: Array<{ title: string; items: ShortcutRow[] }> = [
  {
    title: 'Playback',
    items: [
      { label: 'Play / Pause', keys: ['Space'] },
      { label: 'Stop (rest pose)', keys: ['S'] },
      { label: 'Previous / Next frame', keys: ['←', '→'] },
      { label: 'Step 5 frames', keys: ['Shift', '←', '→'] },
      { label: 'Toggle loop', keys: ['L'] },
    ],
  },
  {
    title: 'View',
    items: [
      { label: 'Frame avatar', keys: ['F'] },
      { label: 'Reset view', keys: ['R'] },
      { label: 'Orbit / Pan / Zoom', keys: ['Drag', 'Right-drag', 'Wheel'] },
      { label: 'Frame avatar (mouse)', keys: ['Double-click'] },
    ],
  },
  {
    title: 'Models',
    items: [
      { label: 'Previous / Next model', keys: ['[', ']'] },
      { label: 'Switch to model 1–9', keys: ['1', '…', '9'] },
    ],
  },
  {
    title: 'Interface',
    items: [
      { label: 'Command palette', keys: ['Ctrl', 'K'] },
      { label: 'Toggle sidebar', keys: ['B'] },
      { label: 'Keyboard shortcuts', keys: ['?'] },
    ],
  },
];

export function ShortcutsModal({ open, onClose }: ShortcutsModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 hidden items-center justify-center bg-black/25 p-4 md:flex"
    >
      <div className="w-full max-w-[440px] rounded-lg border border-[#cfd3cd] bg-[#f7f8f6] dark:border-[#43494d] dark:bg-[#2c3033]">
        <div className="flex items-center justify-between border-b border-[#dcdfda] px-4 py-3 dark:border-[#3d4347]">
          <h2 className="text-sm font-semibold text-[#1c1f1e] dark:text-[#ecefeb]">
            Keyboard shortcuts
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            title="Close (Esc)"
            className="-mr-1 flex h-8 w-8 items-center justify-center rounded-md text-[#5c625f] hover:bg-[#e7e9e5] hover:text-[#1c1f1e] dark:text-[#989e9b] dark:hover:bg-[#363c40] dark:hover:text-[#ecefeb]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="bench-scroll max-h-[70vh] space-y-4 overflow-y-auto p-4">
          {SHORTCUT_GROUPS.map((group) => (
            <section key={group.title} className="space-y-1.5">
              <h3 className="text-[11px] font-semibold text-[#5c625f] dark:text-[#989e9b]">
                {group.title}
              </h3>
              <div className="divide-y divide-[#e4e6e2] rounded-md border border-[#dcdfda] bg-[#f7f8f6] dark:divide-[#383e42] dark:border-[#3d4347] dark:bg-[#272b2e]">
                {group.items.map((row) => (
                  <div
                    key={row.label}
                    className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                  >
                    <span className="text-[#1c1f1e] dark:text-[#ecefeb]">{row.label}</span>
                    <div className="flex shrink-0 items-center gap-1">
                      {row.keys.map((k, idx) => (
                        <kbd
                          key={`${row.label}-${idx}`}
                          className="rounded border border-[#cfd3cd] bg-[#ebece9] px-1.5 py-0.5 font-mono text-[11px] text-[#1c1f1e] dark:border-[#495055] dark:bg-[#32373b] dark:text-[#ecefeb]"
                        >
                          {k}
                        </kbd>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
