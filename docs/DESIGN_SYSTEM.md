---
name: FrameForge
version: 0.1.0
description: Dense, dark, neutral-canvas editing workspace with a single warm accent and a distinct violet "AI origin" signal.
colors:
  canvas: "#0B0D10"
  surface-1: "#12151A"
  surface-2: "#181C22"
  surface-3: "#20252D"
  hairline: "#2A303A"
  hairline-strong: "#3A424E"
  ink: "#E8EBF0"
  ink-muted: "#AAB2BF"
  ink-subtle: "#7A8494"
  ink-disabled: "#525B69"
  primary: "#FF7A1A"
  primary-hover: "#FF8F3D"
  primary-pressed: "#E8650A"
  on-primary: "#140A02"
  ai: "#9B8CFF"
  ai-surface: "#1B1833"
  playhead: "#FF4D5E"
  success: "#3FB67A"
  warning: "#E5B23A"
  danger: "#F0566A"
  info: "#4C9AFF"
  clip-video: "#3B6FD4"
  clip-audio: "#2F9E8F"
  clip-caption: "#C48A2C"
  clip-effect: "#8A5CC4"
typography:
  display: { fontFamily: "Inter", fontSize: 40px, fontWeight: 600, lineHeight: 1.1, letterSpacing: -0.02em }
  h1: { fontFamily: "Inter", fontSize: 28px, fontWeight: 600, lineHeight: 1.2 }
  h2: { fontFamily: "Inter", fontSize: 20px, fontWeight: 600, lineHeight: 1.3 }
  body: { fontFamily: "Inter", fontSize: 14px, fontWeight: 400, lineHeight: 1.5 }
  body-sm: { fontFamily: "Inter", fontSize: 12px, fontWeight: 400, lineHeight: 1.45 }
  label: { fontFamily: "Inter", fontSize: 12px, fontWeight: 500, lineHeight: 1.2, letterSpacing: 0.02em }
  mono: { fontFamily: "JetBrains Mono", fontSize: 12px, fontWeight: 400, lineHeight: 1.4 }
rounded: { none: 0px, sm: 4px, md: 6px, lg: 10px, full: 9999px }
spacing: { 1: 4px, 2: 8px, 3: 12px, 4: 16px, 5: 24px, 6: 32px, 7: 48px, 8: 64px }
components:
  button-primary: { backgroundColor: "{colors.primary}", textColor: "{colors.on-primary}", rounded: "{rounded.md}", height: 32px, padding: "0 12px" }
  button-secondary: { backgroundColor: "{colors.surface-3}", textColor: "{colors.ink}", rounded: "{rounded.md}", height: 32px }
  panel: { backgroundColor: "{colors.surface-1}", rounded: "{rounded.lg}" }
---

# DESIGN_SYSTEM — FrameForge

> **Agent rule:** use these tokens only. No raw hex/px in components — map tokens into the Tailwind 4 theme (`@theme`) and CSS variables in P3-T07. Lint this file: `npx @google/design.md lint docs/DESIGN_SYSTEM.md`.

## 1. Overview and tone

A **pro tool that feels calm**: dark, dense, quiet chrome so footage is the brightest thing on screen. Neutral grays (no color cast on panels around video), **one** warm accent for primary actions and selection, **violet reserved for "made by AI"** so users can always see what the assistant touched. Tone: precise, confident, never cute in the editor. The landing page may be more expressive (§8).

## 2. Where the references fit

| Source | How we use it | Do not |
|---|---|---|
| **opendesignmd.com** (DESIGN.md format; dense dark developer-tool systems) | Structure of this file; *mood* of dense, hairline-bordered dark UI | Copy any brand's palette, logo or wording — our palette is original |
| **vibrant.design** | Moodboard/inspiration for landing sections and layout rhythm | Treat as a component source |
| **ui.aceternity.com** (React + Tailwind + motion components) | **Landing page only** (hero, feature grid, subtle backgrounds), free components, copied into `apps/web/src/features/landing` | Use in the editor; commit Pro components without a license; add heavy effects that hurt LCP |

## 3. Color

- **Surfaces** step lighter with elevation: canvas → surface-1 (panels) → surface-2 (inputs, cards) → surface-3 (hover, menus). Separate with 1px `hairline`, not shadows.
- **Ink**: `ink` for primary text, `ink-muted` for labels, `ink-subtle` for hints, `ink-disabled` for disabled.
- **Primary (ember)** — primary buttons, active tool, selection outline, focus ring accent. Text on it is `on-primary`.
- **AI (violet)** — AI chat messages, proposal cards, *AI-origin badge on clips/commits*, never for generic actions.
- **Playhead** red-coral — only the playhead and its time bubble.
- **Semantic** — success/warning/danger/info for status only; never the sole signal (pair with icon + text).
- **Track clip colors** are muted so selection (primary outline, 2px) always reads on top.
- **Contrast:** all text/background pairs ≥ 4.5:1 (UI components ≥ 3:1). Automated check in `apps/web` unit tests (P3-T07) fails the build if a token pair regresses.
- A **light theme** is out of scope for v1; tokens are structured (CSS variables) so it can be added later.

## 4. Typography

Inter (UI) and JetBrains Mono (timecodes, IDs, hashes, code), **self-hosted** via `@fontsource` (no third-party font requests). Base size 14px; dense panels 12px. Timecodes always mono with tabular numerals. Max line length 72ch for prose (docs/landing).

## 5. Layout, spacing, shape

- 4px base grid; panel padding `3` (12px), section gaps `4` (16px).
- Radii: controls `md` (6), panels `lg` (10), clips `sm` (4), pills `full`.
- Elevation: menus/popovers use `surface-3` + 1px `hairline-strong` + soft shadow `0 8px 24px rgb(0 0 0 / 0.45)`. Panels are flat.
- Editor shell: top bar (project, branch, status) · left (assets/AI) · center (preview over timeline) · right (inspector/history). Panels resizable with keyboard-accessible splitters; layout persisted per user.

## 6. Component specs (editor)

| Component | Spec |
|---|---|
| **Button primary** | `primary` bg, `on-primary` text, 32px height, `md` radius; hover `primary-hover`; pressed `primary-pressed`; focus ring 2px `primary` + 2px `canvas` offset; disabled 40 % opacity + `aria-disabled` |
| **Button secondary / ghost** | `surface-3` / transparent; border `hairline`; same sizing |
| **Icon button** | 28×28 hit area ≥ 24×24 CSS px; tooltip with name + shortcut |
| **Input / select** | `surface-2`, 1px `hairline`, `md` radius, 32px; focus: border `primary`; error: border `danger` + message below (never color-only) |
| **Panel / card** | `surface-1`, `lg` radius, 1px `hairline` |
| **Timeline clip** | height 44px (track dependent), `sm` radius, type color fill at 85 %, label `body-sm`, trim handles 6px hit-zones, selected = 2px `primary` outline; **AI-origin** = 2px `ai` left rail + ✦ badge; missing media = hatched `danger` pattern + icon |
| **Playhead** | 1px `playhead` line + 10px handle + mono time bubble |
| **Track header** | 160px wide, mute/solo/lock/visibility toggles with `aria-pressed` |
| **Toast** | bottom-left stack, `surface-3`, auto-dismiss 5s (errors persist), always includes Undo when reversible |
| **AI message** | `ai-surface` bubble, `ai` 1px border; user messages `surface-2` |
| **Proposal card** | `ai-surface`, deterministic change list (icon + count + duration per op group), risk chip, **Approve** (primary) / **Reject** (secondary) / **Preview** |
| **Diff chip** | added = `success`, removed = `danger`, moved/trimmed = `info`, AI = `ai`; always with +/−/→ glyph |
| **Dialog** | `surface-2`, focus-trapped, Esc closes (except destructive confirm which needs explicit choice) |
| **Skeleton** | `surface-2` → `surface-3` shimmer (disabled under reduced motion) |

## 7. Motion

Purposeful and short: 100–150 ms ease-out for hover/press/panel reveal; 200 ms max for dialogs. **No animation on the timeline or preview while playing.** `prefers-reduced-motion: reduce` → transitions become instant, shimmer becomes static. Landing page may use richer motion (Aceternity) but must keep LCP < 2.5 s and respect reduced motion.

## 8. Landing page rules

Expressive but honest: dark canvas, large display type, one demo GIF/video of the real app, grid of feature cards, privacy section (copy from `CONTENT.md`). Use Aceternity **free** components only after a license check (`ui.aceternity.com/licence`); keep effects behind `prefers-reduced-motion`; no stock imagery implying features we don't have.

## 9. Do / Don't

| Do | Don't |
|---|---|
| Use tokens via Tailwind theme/CSS vars | Hardcode colors, radii, spacing |
| Pair color with icon/text | Rely on color alone |
| Keep chrome quiet, footage bright | Add gradients/glows in the editor |
| Show AI-origin consistently | Reuse violet for non-AI UI |
| Keep density: 12–14px, 4px grid | Enlarge controls to "friendly" sizes in the editor |
