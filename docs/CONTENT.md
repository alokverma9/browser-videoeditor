# CONTENT — FrameForge copy deck

> Source of truth for all user-facing text. **Agents: do not invent copy** — use these strings (keys in `apps/web/src/content/en.ts`, one key per string). Add missing strings here via A1 (log it) before using them. Tone: calm, precise, plain language; sentence case; no exclamation marks in errors; never over-promise. Claims here must stay true to [SECURITY](SECURITY.md) §6.

## 1. Product basics

| Key | Text |
|---|---|
| `brand.name` | FrameForge |
| `brand.tagline` | Edit video in your browser. Keep every version. |
| `brand.oneLiner` | A local-first video editor with built-in version history and an AI assistant that asks before it changes anything. |
| `meta.title` | FrameForge — local-first video editor with version history |
| `meta.description` | Edit, branch and compare video projects in your browser. Footage stays on your device. An AI assistant proposes edits you can review and undo. |

## 2. Landing page

**Hero**
- H1: `Edit locally. Experiment freely. Never lose a cut.`
- Sub: `FrameForge runs in your browser and keeps your footage on your device. Save versions, try alternatives side by side, and let an AI assistant propose edits you approve first.`
- Primary CTA: `Open the editor` · Secondary CTA: `View on GitHub`
- Note under CTAs: `Works in Chrome and Edge on desktop.`

**Feature cards**
1. **Your footage stays put** — `Editing, preview and export run on your device. Nothing is uploaded unless you turn on a cloud feature.`
2. **Save versions, not copies** — `Commit your timeline, restore any earlier version, and see exactly what changed — without duplicating gigabytes of media.`
3. **Try alternatives safely** — `Branch an idea, compare it side by side with the original, and switch back anytime. Your unsaved work is always kept.`
4. **An assistant that asks first** — `Ask for silence removal, captions or a tighter cut. You review a clear list of changes, preview them, then approve — or reject.`
5. **Undo that understands AI** — `Every assistant change is one undo step and is marked on your timeline, so you always know what it touched.`
6. **Built for real footage** — `Handles long recordings with proxies, crash recovery and resumable export.`

**How it works**
1. `Import your footage` — `Pick files from your computer. FrameForge references them in place.`
2. `Edit and save versions` — `Cut, caption and mix. Save a version whenever you like.`
3. `Export` — `Render an MP4 on your device — 16:9 or vertical 9:16.`

**Privacy section**
- Heading: `Privacy you can verify`
- Body: `Your footage, projects and exports stay on your device by default. Silence removal and captions run locally. If you use the AI assistant, only text is sent — a transcript excerpt and a summary of your timeline, never your video, audio, file names or metadata — and only after you give permission for that project. The code is open source, so you can check.`

**Honest limitations**
- `Desktop Chrome and Edge only for now.` · `Needs a GPU with WebGPU support.` · `Some phone formats (such as HEVC) depend on your computer’s codecs.` · `Merge and cloud sync are early features.`

**Footer:** `Open source under the {LICENSE} license.` · links: GitHub · Documentation · Security · Privacy.

## 3. FAQ

| Q | A |
|---|---|
| Is my footage uploaded? | `No. Editing, preview and export happen on your device. Footage is only uploaded if you explicitly enable media sync for a project.` |
| What does the AI assistant see? | `Only text: part of a transcript and a summary of your timeline. It never receives your video or audio, file names, or file metadata.` |
| Do I need an account? | `No. Local editing works without one. Accounts are only needed for optional cloud sync and hosted AI.` |
| Can I use my own AI key? | `Yes. You can add your own API key; it stays on your device and is sent only to the provider you choose.` |
| Which browsers work? | `Current Chrome and Edge on desktop.` |
| What if my browser data is cleared? | `Local projects live in browser storage, so clearing site data deletes them. Turn on the folder backup to keep a copy on disk.` |
| Can I collaborate with others? | `Not yet. Sharing and teamwork are planned after 1.0.` |
| Is it free? | `The editor is free and open source. Optional hosted features may have limits.` |

## 4. App chrome and common UI

| Key | Text |
|---|---|
| `action.saveVersion` | Save version |
| `action.restore` | Restore this version |
| `action.compare` | Compare |
| `action.newAlternative` | New alternative |
| `action.combine` | Combine alternatives |
| `action.export` | Export video |
| `action.undo` / `action.redo` | Undo / Redo |
| `status.saved` | Saved · {time} ago |
| `status.saving` | Saving… |
| `status.readOnly` | This project is open in another tab. You can look, but not edit. |
| `status.takeOver` | Edit here instead |
| `status.offline` | Offline — changes are saved on this device. |
| `empty.projects` | `No projects yet. Create one, or import footage to get started.` |
| `empty.assets` | `Drop video or audio files here, or choose files.` |
| `empty.history` | `No saved versions yet. Save a version to mark this moment.` |
| `empty.ai` | `Ask for an edit, like “remove the silences” or “add captions”. Nothing changes until you approve.` |
| `unsupported.title` | This browser can’t run FrameForge yet |
| `unsupported.body` | `FrameForge needs current Chrome or Edge on a desktop computer with WebGPU and WebCodecs. {reason}` |
| `desktop.title` | FrameForge works on a desktop |
| `desktop.body` | `The editor needs a larger screen and a keyboard. Open this page on a computer to start editing.` |

## 5. Dialogs

| Key | Text |
|---|---|
| `dlg.saveVersion.title` | Save version |
| `dlg.saveVersion.hint` | `Describe what changed so you can find it later.` (placeholder: `Tighten the intro`) |
| `dlg.deleteProject.title` | Delete “{name}”? |
| `dlg.deleteProject.body` | `This removes the project from this device. Your original video files are not touched.` |
| `dlg.deleteProject.confirm` | Delete project |
| `dlg.takeOver.title` | Edit in this tab? |
| `dlg.takeOver.body` | `The other tab will become read-only. Unsaved changes there are already stored.` |
| `dlg.switchBranch.note` | `Your unsaved edits on “{name}” are kept.` |
| `dlg.storageWarn.title` | Browser storage can be cleared |
| `dlg.storageWarn.body` | `Projects are stored in your browser. Clearing site data removes them. We recommend turning on folder backup.` (CTA: `Choose backup folder`) |

## 6. AI assistant

| Key | Text |
|---|---|
| `ai.consent.title` | Use the AI assistant on this project? |
| `ai.consent.body` | `To plan edits, FrameForge will send to {provider}: a transcript excerpt and a summary of your timeline (track and clip counts, durations). It will not send video, audio, file names or metadata.` |
| `ai.consent.allow` / `ai.consent.deny` | Allow for this project / Not now |
| `ai.context.chip` | Transcript {from}–{to} · Timeline summary |
| `ai.proposal.title` | Proposed changes |
| `ai.proposal.risk.low` | Low impact |
| `ai.proposal.risk.medium` | Review recommended |
| `ai.proposal.risk.high` | Large change |
| `ai.proposal.approve` / `ai.proposal.reject` / `ai.proposal.preview` | Approve / Reject / Preview |
| `ai.proposal.line.removeSilence` | `Remove {count} silent sections ({duration} total)` |
| `ai.proposal.line.addCaptions` | `Add {count} captions` |
| `ai.proposal.line.gain` | `Change volume by {db} dB on {target}` |
| `ai.proposal.line.trim` | `Keep {count} sections ({duration})` |
| `ai.proposal.line.overlay` | `Add text overlay: “{text}”` |
| `ai.proposal.line.reframe` | `Create a 9:16 version (center crop)` |
| `ai.proposal.stale` | `Your project changed since this was proposed.` (CTA: `Update proposal`) |
| `ai.proposal.invalid` | `The assistant returned something I couldn’t use. Nothing was changed.` |
| `ai.applied` | `Applied “{title}”. You can undo this in one step.` |
| `ai.badge.tooltip` | `Made by the assistant · {prompt}` |

## 7. Errors (stable code → message → action)

| Code | Message | Action |
|---|---|---|
| `E_CODEC_UNSUPPORTED` | `This file uses a format your browser can’t decode ({codec}). Your file is unchanged.` | `Learn about formats` / `Choose another file` |
| `E_MEDIA_CORRUPT` | `This file looks damaged or incomplete, so it can’t be imported.` | `Choose another file` |
| `E_MEDIA_TOO_LARGE_PARSE` | `This file’s structure is larger than FrameForge can safely read.` | `Choose another file` |
| `E_ASSET_MISSING` | `“{name}” can’t be found. It may have been moved or renamed.` | `Relink file` |
| `E_STORAGE_FULL` | `There isn’t enough browser storage for this. Free up space or choose a smaller project.` | `Open storage settings` |
| `E_STORAGE_WRITE` | `Couldn’t save your latest changes. Your project is still open — export a backup now.` | `Back up now` |
| `E_LOCKED` | `This project is being edited in another tab.` | `Edit here instead` |
| `E_OP_INVALID` | `That edit isn’t possible here. Nothing was changed.` | — |
| `E_EXPORT_FAILED` | `Export stopped at {percent}%. Your project is safe.` | `Resume` / `Start over` |
| `E_GPU_UNAVAILABLE` | `Your graphics setup doesn’t support WebGPU, which FrameForge needs for preview.` | `See requirements` |
| `E_AI_PROVIDER` | `The AI provider couldn’t complete the request. Nothing was changed.` | `Try again` |
| `E_AI_NO_CREDITS` | `You’re out of assistant credits for now.` | `See usage` |
| `E_SYNC_CONFLICT` | `This project changed on another device. Let’s combine the changes.` | `Review changes` |
| `E_RATE_LIMITED` | `Too many requests. Please wait a moment and try again.` | `Retry` |
| `E_UNKNOWN` | `Something went wrong. Your project is safe. Copy diagnostics to report it.` | `Copy diagnostics` |

## 8. Toasts

`toast.versionSaved` → `Version saved.` (Undo not applicable) · `toast.restored` → `Restored “{name}”.` + `Undo` · `toast.proxyReady` → `Smoother playback is ready for “{name}”.` · `toast.exportDone` → `Export finished.` + `Show file` · `toast.backupDone` → `Backup updated.`

## 9. README intro (copy for P0-T09/P14)

> **FrameForge** is a local-first, browser-based video editor with Git-style version history for timelines and an approval-gated AI assistant. Editing, preview and export run on your device using Rust/WebAssembly, WebCodecs and WebGPU. See [docs/](docs/) for architecture, security and the build plan.
> **Status:** under active development — see the roadmap in `CHANGELOG.md` and releases.

## 10. Sample placeholders for tests/fixtures

Captions and demo transcripts use short neutral sentences (e.g., “Welcome back to the channel.”, “Today we’re looking at three tips.”). Do not use real people’s names or brands in fixtures.
