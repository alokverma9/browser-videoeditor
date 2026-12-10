import { type KeyboardEvent, type PointerEvent, useRef } from "react";
import { cn } from "../lib/cn.js";

export interface ResizableSplitterProps {
  orientation: "horizontal" | "vertical";
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (next: number) => void;
}

/**
 * Keyboard-accessible and pointer-draggable panel splitter.
 * Arrow keys adjust by 2 units (Shift+Arrow by 10); Home/End jump to min/max.
 */
export function ResizableSplitter({
  orientation,
  label,
  value,
  min,
  max,
  onChange,
}: ResizableSplitterProps) {
  const dragStartRef = useRef<{ pos: number; initial: number } | null>(null);
  const clamp = (n: number) => Math.min(max, Math.max(min, Math.round(n)));

  const handleKeyDown = (e: KeyboardEvent<HTMLHRElement>) => {
    const step = e.shiftKey ? 10 : 2;
    const isVertical = orientation === "vertical";

    if ((isVertical && e.key === "ArrowLeft") || (!isVertical && e.key === "ArrowUp")) {
      e.preventDefault();
      onChange(clamp(value - step));
    } else if ((isVertical && e.key === "ArrowRight") || (!isVertical && e.key === "ArrowDown")) {
      e.preventDefault();
      onChange(clamp(value + step));
    } else if (e.key === "Home") {
      e.preventDefault();
      onChange(min);
    } else if (e.key === "End") {
      e.preventDefault();
      onChange(max);
    }
  };

  const handlePointerDown = (e: PointerEvent<HTMLHRElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = {
      pos: orientation === "vertical" ? e.clientX : e.clientY,
      initial: value,
    };
  };

  const handlePointerMove = (e: PointerEvent<HTMLHRElement>) => {
    if (dragStartRef.current === null) return;
    const current = orientation === "vertical" ? e.clientX : e.clientY;
    const deltaPx = current - dragStartRef.current.pos;
    // Scale 10px ≈ 1% for responsive drag without needing parent ref measurement
    onChange(clamp(dragStartRef.current.initial + deltaPx / 10));
  };

  const handlePointerUp = (e: PointerEvent<HTMLHRElement>) => {
    if (dragStartRef.current !== null) {
      e.currentTarget.releasePointerCapture(e.pointerId);
      dragStartRef.current = null;
    }
  };

  return (
    <hr
      tabIndex={0}
      aria-label={label}
      aria-orientation={orientation}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      onKeyDown={handleKeyDown}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      className={cn(
        "m-0 border-0 shrink-0 bg-hairline hover:bg-primary focus-visible:bg-primary focus-visible:outline-2 focus-visible:outline-primary transition-colors duration-150",
        orientation === "vertical"
          ? "w-1 cursor-col-resize h-full"
          : "h-1 cursor-row-resize w-full",
      )}
    />
  );
}
