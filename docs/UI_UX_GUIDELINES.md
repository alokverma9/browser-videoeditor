# UI_UX_GUIDELINES — FrameForge

> Visual tokens: [DESIGN_SYSTEM](DESIGN_SYSTEM.md). Copy: [CONTENT](CONTENT.md). Every UI task in `TASKS.md` is only done when it satisfies **§2 (a11y), §3 (states)** and the relevant parts of §4–§7.

## 1. Responsive behavior

FrameForge's editor is a **desktop application**. Marketing/landing/docs pages are fully responsive.

| Breakpoint | Width | Behavior |
|---|---|---|
| `sm` | < 640 | Landing: single column. **Editor: "Desktop required" screen** (explains, links to landing) |
| `md` | 640–1023 | Landing: two columns. Editor: same "Desktop required" screen |
| `lg` | 1024–1439 | Editor: collapsed side panels (icon rail), inspector as drawer |
| `xl` | 1440–1919 | Editor: full layout (assets/AI · preview+timeline · inspector/history) |
| `2xl` | ≥ 1920 | Editor: full layout, larger preview, optional second monitor preview window (post-1.0) |

Minimum editor viewport: 1024×680. Respect browser zoom up to 200 % without loss of function (reflow to drawers).

## 2. Accessibility (WCAG 2.2 AA — required)

- **Keyboard-first:** every function reachable by keyboard; logical tab order; visible focus (2px ring, §DESIGN_SYSTEM); no keyboard traps; splitters adjustable with arrow keys.
- **Timeline accessibility:** the canvas timeline is mirrored by an **accessible structure** (a visually-hidden, virtualized list/tree exposing tracks → clips with name, start, duration, selected state) and live-region announcements for operations ("Clip split at 00:12:04"). Document the keyboard model in-app (`?` opens shortcut sheet).
- **Names/roles/states:** all controls have accessible names; toggles use `aria-pressed`; menus/dialogs use Radix semantics; status changes use `aria-live="polite"` (errors `assertive`).
- **Color:** never the only signal; contrast ≥ 4.5:1 text, ≥ 3:1 UI; check forced-colors mode renders usable.
- **Motion:** honor `prefers-reduced-motion`; no auto-playing motion > 5 s without pause control.
- **Targets:** pointer targets ≥ 24×24 CSS px (WCAG 2.2 2.5.8); drag operations have keyboard alternatives (move by arrows, trim by `[`/`]`).
- **Forms:** labels always visible, errors tied with `aria-describedby`, no placeholder-as-label.
- **Testing:** `@axe-core/playwright` on every route and key states in CI; manual keyboard + screen-reader pass in P14.

## 3. Required states (every data-driven component)

| State | Requirement |
|---|---|
| **Loading** | Skeleton matching layout (no layout shift); long operations show determinate progress + cancel; > 400 ms shows spinner/skeleton, < 400 ms shows nothing |
| **Empty** | Explain what belongs here + one primary action (copy in CONTENT.md) |
| **Error** | Plain-language message, cause if known, **recovery action** (retry / relink / open diagnostics); never raw stack traces or codes alone |
| **Partial** | e.g. some assets missing: editor remains usable, missing items hatched, banner with "Relink" |
| **Offline** | Editor works fully offline; cloud features show "Offline — changes saved locally" |
| **Unsupported** | Browser/GPU/codec limitations: specific explanation, supported list, no dead ends |
| **Busy/locked** | Second tab → read-only banner with "Take over here" (explicit, with warning) |
| **Success** | Quiet confirmation (toast with Undo when reversible) |

## 4. Interaction patterns

- **Undo is the safety net.** All edits reversible; destructive actions use undo-toast instead of confirm dialogs. Confirm dialogs only for: deleting a project, discarding a branch with uncommitted work, taking over a locked project, sending data off-device.
- **Gestures → one op.** Drags show live preview via transient state and commit one op on release (one undo entry). `Esc` cancels a drag.
- **Snapping:** playhead, clip edges, markers; hold `Alt` to disable. Visible snap guide.
- **Selection:** click, shift-range, cmd/ctrl-toggle, marquee; selection always visible in timeline, inspector, and a11y tree.
- **Shortcuts (defaults):** `Space` play/pause · `J/K/L` reverse/stop/forward (repeat = faster) · `←/→` frame step · `Shift+←/→` 10 frames · `S` split at playhead · `Delete` ripple delete · `Shift+Delete` lift · `[`/`]` trim to playhead · `Cmd/Ctrl+Z` / `Shift+Z` undo/redo · `Cmd/Ctrl+K` commit · `Cmd/Ctrl+E` export · `Cmd/Ctrl+/` AI panel · `?` shortcut sheet. Never hijack browser-critical shortcuts (`Cmd+R`, `Cmd+W`, `Cmd+T`).
- **Long-running work** (import hashing, proxies, transcription, export) shows in a task tray: name, progress, ETA when reliable, cancel, and survives navigation.
- **Autosave** is silent; status chip shows "Saved · 2 s ago" or "Saving…"; failures escalate to a banner immediately.

## 5. Version control UX

- Vocabulary: **Save version** (commit), **Versions** (history), **Alternatives** (branches), **Compare**, **Restore**, **Combine** (merge). Git terms appear in tooltips/advanced view.
- Compare view: synchronized A | B wipe from one compositor; diff list on the side groups changes (aggregated for AI edits: "Removed 14 silences, 38 s").
- Switching alternatives never loses work: show "Your unsaved edits on *name* are kept."

## 6. AI assistant UX

- Panel structure: conversation · context chips (what the AI can see: "Transcript 00:00–10:00", "Timeline summary") · composer.
- **Consent first:** before first off-device AI use per project, a dialog states exactly what will be sent and to whom; user can choose BYOK, hosted, or local-only features.
- **Proposal card is the only way AI changes anything.** Contents generated from ops by deterministic code: grouped counts, total duration changed, risk chip, affected range highlighted on timeline on hover. Text the model wrote (captions/overlays) is shown literally with an edit affordance.
- Approve → one undo step "AI: <title>"; Reject → discarded; Preview → renders changed range only; Stale → "Your project changed. Update proposal" (auto-rebase if possible).
- Show AI-origin markers (violet rail + ✦) on resulting clips; hovering reveals the prompt and proposal ID.
- Never show the model's free-text *summary* as the description of what will change.
- Errors: "The assistant returned something I couldn't use. Nothing was changed." + retry (max 3 revise loops).

## 7. Animation and feedback preferences

100–150 ms ease-out UI transitions; no animation during playback; skeleton shimmer only while loading; progress bars determinate when possible; haptic-free (desktop). Reduced motion → instant. Sound: none by default.

## 8. Writing and microcopy

Use CONTENT.md strings. Sentence case. Verbs on buttons ("Save version", "Export video"). Errors state what happened, whether data is safe, and what to do next. No blame, no jargon without a tooltip, no exclamation marks in errors.

## 9. Performance rules for UI

Main thread tasks ≤ 50 ms; timeline renders only visible range (virtualized, Canvas/WebGL); React re-renders limited to changed projection slices; images/waveforms/thumbnails lazy and cached; bundle budget: initial JS ≤ 250 KB gz for landing route, editor shell ≤ 450 KB gz (WASM and models loaded on demand, cached in OPFS).

## 10. Skills to use for UI work

See `.agent/SKILLS_AND_MCP.md`: frontend-design, web-design-guidelines, React best-practices, and an animation-craft skill. Pick **one** design-opinion skill; DESIGN_SYSTEM.md tokens always win over a skill's taste.
