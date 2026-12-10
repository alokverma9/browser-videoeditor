export interface ShortcutSpec {
  id: string;
  keys: string;
  label: string;
  group: "Playback" | "Timeline" | "Edit";
}

export const EDITOR_SHORTCUTS: readonly ShortcutSpec[] = [
  { id: "play-pause", keys: "Space", label: "Play / Pause", group: "Playback" },
  { id: "shuttle-rev", keys: "J", label: "Shuttle reverse (-1x, -2x, -4x)", group: "Playback" },
  { id: "shuttle-stop", keys: "K", label: "Stop shuttle", group: "Playback" },
  { id: "shuttle-fwd", keys: "L", label: "Shuttle forward (1x, 2x, 4x)", group: "Playback" },
  { id: "step-back", keys: "←", label: "Step backward 1 frame", group: "Playback" },
  { id: "step-fwd", keys: "→", label: "Step forward 1 frame", group: "Playback" },
  { id: "step-10", keys: "Shift + ← / →", label: "Step 10 frames", group: "Playback" },
  { id: "split", keys: "S", label: "Split clip at playhead", group: "Timeline" },
  { id: "ripple-del", keys: "Delete", label: "Ripple delete selected", group: "Timeline" },
  { id: "lift-del", keys: "Shift + Delete", label: "Lift delete selected", group: "Timeline" },
  { id: "trim-start", keys: "[", label: "Trim clip start to playhead", group: "Timeline" },
  { id: "trim-end", keys: "]", label: "Trim clip end to playhead", group: "Timeline" },
  { id: "undo", keys: "Ctrl/Cmd + Z", label: "Undo", group: "Edit" },
  { id: "redo", keys: "Ctrl/Cmd + Shift + Z", label: "Redo", group: "Edit" },
  { id: "shortcut-sheet", keys: "?", label: "Keyboard shortcuts", group: "Edit" },
] as const;

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as { tagName?: string; isContentEditable?: boolean };
  if (el.isContentEditable) return true;
  const tag = el.tagName?.toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

export interface ShortcutHandlers {
  onTogglePlay: () => void;
  onShuttleReverse: () => void;
  onShuttleStop: () => void;
  onShuttleForward: () => void;
  onStepFrames: (frames: number) => void;
  onSplit: () => void;
  onRippleDelete: () => void;
  onLiftDelete: () => void;
  onTrimStartToPlayhead: () => void;
  onTrimEndToPlayhead: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onToggleShortcutSheet: () => void;
  onEscape: () => void;
}

const BROWSER_RESERVED_MOD_KEYS = new Set(["r", "w", "t", "l", "n"]);

/**
 * Resolves a KeyboardEvent to an editor action, ignoring editable inputs
 * and browser-reserved shortcuts (Cmd/Ctrl+R, W, T, L, N).
 * Returns `true` if handled.
 */
export function handleEditorKeyDown(
  e: Pick<
    KeyboardEvent,
    "key" | "code" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey" | "target" | "preventDefault"
  >,
  handlers: ShortcutHandlers,
): boolean {
  if (isEditableTarget(e.target)) {
    if (e.key === "Escape") {
      handlers.onEscape();
      return true;
    }
    return false;
  }

  const mod = e.ctrlKey || e.metaKey;
  const keyLower = e.key.toLowerCase();

  if (mod && BROWSER_RESERVED_MOD_KEYS.has(keyLower)) {
    return false;
  }

  if (mod && keyLower === "z") {
    e.preventDefault();
    if (e.shiftKey) {
      handlers.onRedo();
    } else {
      handlers.onUndo();
    }
    return true;
  }

  if (mod || e.altKey) return false;

  if (e.key === "?" || (e.key === "/" && e.shiftKey)) {
    e.preventDefault();
    handlers.onToggleShortcutSheet();
    return true;
  }

  switch (e.key) {
    case " ":
      e.preventDefault();
      handlers.onTogglePlay();
      return true;
    case "j":
    case "J":
      e.preventDefault();
      handlers.onShuttleReverse();
      return true;
    case "k":
    case "K":
      e.preventDefault();
      handlers.onShuttleStop();
      return true;
    case "l":
    case "L":
      e.preventDefault();
      handlers.onShuttleForward();
      return true;
    case "ArrowLeft":
      e.preventDefault();
      handlers.onStepFrames(e.shiftKey ? -10 : -1);
      return true;
    case "ArrowRight":
      e.preventDefault();
      handlers.onStepFrames(e.shiftKey ? 10 : 1);
      return true;
    case "s":
    case "S":
      e.preventDefault();
      handlers.onSplit();
      return true;
    case "Delete":
    case "Backspace":
      e.preventDefault();
      if (e.shiftKey) {
        handlers.onLiftDelete();
      } else {
        handlers.onRippleDelete();
      }
      return true;
    case "[":
      e.preventDefault();
      handlers.onTrimStartToPlayhead();
      return true;
    case "]":
      e.preventDefault();
      handlers.onTrimEndToPlayhead();
      return true;
    case "Escape":
      handlers.onEscape();
      return true;
    default:
      return false;
  }
}
