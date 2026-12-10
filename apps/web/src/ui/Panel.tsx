import type { HTMLAttributes } from "react";
import { cn } from "../lib/cn.js";

export interface PanelProps extends HTMLAttributes<HTMLElement> {
  /** Optional accessible heading ID for `aria-labelledby`. */
  label?: string;
}

/** Flat surface-1 panel with 1px hairline border per DESIGN_SYSTEM.md. */
export function Panel({ className, label, children, ...props }: PanelProps) {
  return (
    <section
      aria-label={label}
      className={cn(
        "bg-surface-1 border border-hairline rounded-lg flex flex-col min-h-0",
        className,
      )}
      {...props}
    >
      {children}
    </section>
  );
}
