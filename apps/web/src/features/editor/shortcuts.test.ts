import { describe, expect, it, vi } from "vitest";
import { handleEditorKeyDown, type ShortcutHandlers } from "./shortcuts.js";

function makeHandlers(): ShortcutHandlers {
  return {
    onTogglePlay: vi.fn(),
    onShuttleReverse: vi.fn(),
    onShuttleStop: vi.fn(),
    onShuttleForward: vi.fn(),
    onStepFrames: vi.fn(),
    onSplit: vi.fn(),
    onRippleDelete: vi.fn(),
    onLiftDelete: vi.fn(),
    onTrimStartToPlayhead: vi.fn(),
    onTrimEndToPlayhead: vi.fn(),
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    onToggleShortcutSheet: vi.fn(),
    onEscape: vi.fn(),
  };
}

function makeEvent(
  key: string,
  opts: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; tagName: string }> = {},
) {
  return {
    key,
    code: key,
    ctrlKey: opts.ctrlKey ?? false,
    metaKey: opts.metaKey ?? false,
    shiftKey: opts.shiftKey ?? false,
    altKey: false,
    target: { tagName: opts.tagName ?? "DIV" } as unknown as EventTarget,
    preventDefault: vi.fn(),
  };
}

describe("handleEditorKeyDown", () => {
  it("dispatches playback, timeline, and undo/redo shortcuts", () => {
    const h = makeHandlers();
    expect(handleEditorKeyDown(makeEvent(" "), h)).toBe(true);
    expect(h.onTogglePlay).toHaveBeenCalledTimes(1);

    expect(handleEditorKeyDown(makeEvent("j"), h)).toBe(true);
    expect(h.onShuttleReverse).toHaveBeenCalledTimes(1);

    expect(handleEditorKeyDown(makeEvent("ArrowRight", { shiftKey: true }), h)).toBe(true);
    expect(h.onStepFrames).toHaveBeenCalledWith(10);

    expect(handleEditorKeyDown(makeEvent("s"), h)).toBe(true);
    expect(h.onSplit).toHaveBeenCalledTimes(1);

    expect(handleEditorKeyDown(makeEvent("Delete"), h)).toBe(true);
    expect(h.onRippleDelete).toHaveBeenCalledTimes(1);

    expect(handleEditorKeyDown(makeEvent("Delete", { shiftKey: true }), h)).toBe(true);
    expect(h.onLiftDelete).toHaveBeenCalledTimes(1);

    expect(handleEditorKeyDown(makeEvent("z", { ctrlKey: true }), h)).toBe(true);
    expect(h.onUndo).toHaveBeenCalledTimes(1);

    expect(handleEditorKeyDown(makeEvent("z", { ctrlKey: true, shiftKey: true }), h)).toBe(true);
    expect(h.onRedo).toHaveBeenCalledTimes(1);

    expect(handleEditorKeyDown(makeEvent("?"), h)).toBe(true);
    expect(h.onToggleShortcutSheet).toHaveBeenCalledTimes(1);
  });

  it("ignores shortcuts inside editable inputs and never hijacks browser-reserved keys", () => {
    const h = makeHandlers();
    expect(handleEditorKeyDown(makeEvent(" ", { tagName: "TEXTAREA" }), h)).toBe(false);
    expect(handleEditorKeyDown(makeEvent("r", { ctrlKey: true }), h)).toBe(false);
    expect(handleEditorKeyDown(makeEvent("w", { metaKey: true }), h)).toBe(false);
    expect(h.onTogglePlay).not.toHaveBeenCalled();
  });
});
