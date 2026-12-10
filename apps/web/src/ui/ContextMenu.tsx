import { useEffect } from "react";

export interface ContextMenuItem {
  id: string;
  label: string;
  shortcut?: string;
  disabled?: boolean;
  onSelect: () => void;
}

export interface ContextMenuProps {
  x: number;
  y: number;
  items: readonly ContextMenuItem[];
  onClose: () => void;
}

export function ContextMenu({ x, y, items, onClose }: ContextMenuProps) {
  useEffect(() => {
    const onPointerDown = () => onClose();
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [onClose]);

  return (
    <div
      role="menu"
      style={{ left: `${x}px`, top: `${y}px` }}
      className="fixed z-50 min-w-48 bg-surface-3 border border-hairline-strong rounded-md py-1 shadow-xl"
      onPointerDown={(e) => e.stopPropagation()}
      data-testid="timeline-context-menu"
    >
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          disabled={item.disabled}
          onClick={() => {
            item.onSelect();
            onClose();
          }}
          className="w-full px-3 py-1.5 text-xs text-left text-ink hover:bg-surface-2 disabled:opacity-40 flex items-center justify-between gap-4"
        >
          <span>{item.label}</span>
          {item.shortcut && (
            <span className="font-mono text-[11px] text-ink-subtle">{item.shortcut}</span>
          )}
        </button>
      ))}
    </div>
  );
}
