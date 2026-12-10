/**
 * User-facing copy strings sourced from docs/CONTENT.md.
 */
export const COPY = {
  brand: {
    name: "FrameForge",
    tagline: "Edit video in your browser. Keep every version.",
    oneLiner:
      "A local-first video editor with built-in version history and an AI assistant that asks before it changes anything.",
  },
  action: {
    newProject: "New project",
    addSequence: "Add sequence",
    saveVersion: "Save version",
    restore: "Restore this version",
    compare: "Compare",
    newAlternative: "New alternative",
    export: "Export video",
    undo: "Undo",
    redo: "Redo",
    copyDiagnostics: "Copy diagnostics",
    diagnosticsCopied: "Diagnostics copied.",
    reload: "Reload editor",
  },
  status: {
    loadingEngine: "Starting engine…",
    engineReady: "Engine ready",
    savedLocal: "In-memory session",
    saved: "Saved · {time} ago",
    saving: "Saving…",
    readOnly: "This project is open in another tab. You can look, but not edit.",
    takeOver: "Edit here instead",
    offline: "Offline — changes are saved on this device.",
  },
  dlg: {
    deleteProject: {
      title: "Delete “{name}”?",
      body: "This removes the project from this device. Your original video files are not touched.",
      confirm: "Delete project",
    },
    takeOver: {
      title: "Edit in this tab?",
      body: "The other tab will become read-only. Unsaved changes there are already stored.",
    },
    storageWarn: {
      title: "Browser storage can be cleared",
      body: "Projects are stored in your browser. Clearing site data removes them. We recommend turning on folder backup.",
      cta: "Choose backup folder",
    },
  },
  empty: {
    projects: "No projects yet. Create one, or import footage to get started.",
    assets: "Drop video or audio files here, or choose files.",
    history: "No saved versions yet. Save a version to mark this moment.",
    ai: "Ask for an edit, like “remove the silences” or “add captions”. Nothing changes until you approve.",
    timeline: "Create a project or add a sequence to start editing.",
  },
  unsupported: {
    title: "This browser can’t run FrameForge yet",
    body: "FrameForge needs current Chrome or Edge on a desktop computer with WebGPU and WebCodecs.",
  },
  desktop: {
    title: "FrameForge works on a desktop",
    body: "The editor needs a larger screen and a keyboard. Open this page on a computer to start editing.",
  },
  errors: {
    unknown: "Something went wrong. Your project is safe. Copy diagnostics to report it.",
    storageFull:
      "There isn’t enough browser storage for this. Free up space or choose a smaller project.",
    storageWrite:
      "Couldn’t save your latest changes. Your project is still open — export a backup now.",
    locked: "This project is being edited in another tab.",
    assetMissing: "“{name}” can’t be found. It may have been moved or renamed.",
    gpuUnavailable:
      "Your graphics setup doesn’t support WebGPU, which FrameForge needs for preview.",
    gpuUnavailableAction: "See requirements",
    opInvalid: "That edit isn’t possible here. Nothing was changed.",
    exportFailed: "Export stopped at {percent}%. Your project is safe.",
  },
  toast: {
    exportDone: "Export finished.",
    exportShowFile: "Show file",
    exportResume: "Resume",
    exportStartOver: "Start over",
  },
} as const;
