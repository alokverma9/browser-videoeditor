import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "../lib/cn.js";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 rounded-md font-medium text-xs transition-colors duration-150 ease-out focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2 disabled:pointer-events-none disabled:opacity-40 cursor-pointer select-none",
  {
    variants: {
      variant: {
        primary:
          "bg-primary text-on-primary hover:bg-primary-hover active:bg-primary-pressed h-8 px-3",
        secondary:
          "bg-surface-3 text-ink border border-hairline hover:border-hairline-strong h-8 px-3",
        ghost:
          "bg-transparent text-ink-muted hover:bg-surface-3 hover:text-ink border border-transparent h-8 px-3",
        icon: "bg-transparent text-ink-muted hover:bg-surface-3 hover:text-ink h-7 w-7 p-0",
      },
    },
    defaultVariants: {
      variant: "secondary",
    },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

/** Base editor button styled strictly with Design System tokens. */
export function Button({ className, variant, type = "button", disabled, ...props }: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled}
      aria-disabled={disabled ? true : undefined}
      className={cn(buttonVariants({ variant }), className)}
      {...props}
    />
  );
}
