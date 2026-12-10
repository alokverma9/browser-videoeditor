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
    offline: "Offline — changes are saved on this device.",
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
  },
} as const;
