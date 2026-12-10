import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface ContextMenuItem {
  id: string;
  label: string;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
  onSelect: () => void;
}

export interface ContextMenuState {
  x: number;
  y: number;
  items: ContextMenuItem[];
}

interface ContextMenuProps {
  menu: ContextMenuState | null;
  onClose: () => void;
}

export function ContextMenu({ menu, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ left: number; top: number }>({ left: 0, top: 0 });

  useLayoutEffect(() => {
    if (!menu) return;
    const el = menuRef.current;
    const width = el?.offsetWidth ?? 180;
    const height = el?.offsetHeight ?? 160;
    const pad = 8;
    const left = Math.max(pad, Math.min(menu.x, window.innerWidth - width - pad));
    const top = Math.max(pad, Math.min(menu.y, window.innerHeight - height - pad));
    setCoords({ left, top });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;

    const handlePointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };

    const handleScrollOrResize = () => onClose();

    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      style={{ left: `${coords.left}px`, top: `${coords.top}px` }}
      className="fixed z-50 min-w-[168px] rounded-md border border-[#cfd3cd] bg-[#f7f8f6] py-1 text-xs text-[#1c1f1e] shadow-sm dark:border-[#43494d] dark:bg-[#2c3033] dark:text-[#ecefeb]"
    >
      {menu.items.map((item) => (
        <div key={item.id}>
          {item.dividerBefore && (
            <div className="my-1 border-t border-[#dcdfda] dark:border-[#3d4347]" />
          )}
          <button
            type="button"
            role="menuitem"
            disabled={item.disabled}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
            className={`flex min-h-[44px] w-full items-center justify-between gap-4 px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40 md:min-h-0 md:py-1.5 ${
              item.danger
                ? 'text-[#9e352d] hover:bg-[#f2e5e4] dark:text-[#e3827a] dark:hover:bg-[#3d2d2c]'
                : 'text-[#1c1f1e] hover:bg-[#e7e9e5] dark:text-[#ecefeb] dark:hover:bg-[#383e42]'
            }`}
          >
            <span>{item.label}</span>
            {item.shortcut && (
              <span className="font-mono text-[10px] text-[#5c625f] dark:text-[#989e9b]">
                {item.shortcut}
              </span>
            )}
          </button>
        </div>
      ))}
    </div>,
    document.body,
  );
}
