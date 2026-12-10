import { describe, expect, it } from "vitest";
import { DESIGN_TOKENS } from "./tokens.js";

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
  return [r, g, b];
}

function linearize(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

function contrastRatio(fg: string, bg: string): number {
  const l1 = luminance(fg);
  const l2 = luminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe("Design system WCAG 2.2 AA contrast", () => {
  const textPairs: ReadonlyArray<[string, string, string]> = [
    ["ink on canvas", DESIGN_TOKENS.ink, DESIGN_TOKENS.canvas],
    ["ink on surface-1", DESIGN_TOKENS.ink, DESIGN_TOKENS.surface1],
    ["ink on surface-2", DESIGN_TOKENS.ink, DESIGN_TOKENS.surface2],
    ["ink on surface-3", DESIGN_TOKENS.ink, DESIGN_TOKENS.surface3],
    ["ink-muted on canvas", DESIGN_TOKENS.inkMuted, DESIGN_TOKENS.canvas],
    ["ink-muted on surface-1", DESIGN_TOKENS.inkMuted, DESIGN_TOKENS.surface1],
    ["ink-muted on surface-2", DESIGN_TOKENS.inkMuted, DESIGN_TOKENS.surface2],
    ["ink-muted on surface-3", DESIGN_TOKENS.inkMuted, DESIGN_TOKENS.surface3],
    ["ink-subtle on canvas", DESIGN_TOKENS.inkSubtle, DESIGN_TOKENS.canvas],
    ["ink-subtle on surface-1", DESIGN_TOKENS.inkSubtle, DESIGN_TOKENS.surface1],
    ["on-primary on primary", DESIGN_TOKENS.onPrimary, DESIGN_TOKENS.primary],
    ["on-primary on primary-hover", DESIGN_TOKENS.onPrimary, DESIGN_TOKENS.primaryHover],
    ["on-primary on primary-pressed", DESIGN_TOKENS.onPrimary, DESIGN_TOKENS.primaryPressed],
    ["ai on ai-surface", DESIGN_TOKENS.ai, DESIGN_TOKENS.aiSurface],
    ["ink on ai-surface", DESIGN_TOKENS.ink, DESIGN_TOKENS.aiSurface],
    ["success on surface-1", DESIGN_TOKENS.success, DESIGN_TOKENS.surface1],
    ["warning on surface-1", DESIGN_TOKENS.warning, DESIGN_TOKENS.surface1],
    ["danger on surface-1", DESIGN_TOKENS.danger, DESIGN_TOKENS.surface1],
    ["info on surface-1", DESIGN_TOKENS.info, DESIGN_TOKENS.surface1],
  ];

  it.each(textPairs)("%s meets >= 4.5:1", (_label, fg, bg) => {
    expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  const uiPairs: ReadonlyArray<[string, string, string]> = [
    ["primary on canvas", DESIGN_TOKENS.primary, DESIGN_TOKENS.canvas],
    ["primary on surface-1", DESIGN_TOKENS.primary, DESIGN_TOKENS.surface1],
    ["playhead on canvas", DESIGN_TOKENS.playhead, DESIGN_TOKENS.canvas],
  ];

  it.each(uiPairs)("%s meets >= 3.0:1 for UI components", (_label, fg, bg) => {
    expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(3.0);
  });
});
