import { create } from "zustand";

export type MediaTaskKind = "hash" | "demux" | "waveform" | "thumbnails" | "proxy" | "export";
export type MediaTaskStatus = "queued" | "running" | "done" | "canceled" | "error";

export interface MediaTaskItem {
  id: string;
  assetId: string;
  kind: MediaTaskKind;
  label: string;
  progress: number;
  status: MediaTaskStatus;
  error?: string | undefined;
  cancel?: (() => void) | undefined;
}

interface TaskTrayState {
  tasks: MediaTaskItem[];
  upsertTask: (task: MediaTaskItem) => void;
  updateProgress: (id: string, progress: number) => void;
  completeTask: (id: string) => void;
  failTask: (id: string, error: string) => void;
  cancelTask: (id: string) => void;
  clearFinished: () => void;
}

export const useTaskTrayStore = create<TaskTrayState>((set) => ({
  tasks: [],
  upsertTask: (task) =>
    set((state) => {
      const idx = state.tasks.findIndex((t) => t.id === task.id);
      if (idx === -1) {
        return { tasks: [...state.tasks, task] };
      }
      const next = [...state.tasks];
      next[idx] = task;
      return { tasks: next };
    }),
  updateProgress: (id, progress) =>
    set((state) => ({
      tasks: state.tasks.map((t) =>
        t.id === id ? { ...t, status: "running", progress: Math.max(0, Math.min(1, progress)) } : t,
      ),
    })),
  completeTask: (id) =>
    set((state) => ({
      tasks: state.tasks.map((t) => (t.id === id ? { ...t, status: "done", progress: 1 } : t)),
    })),
  failTask: (id, error) =>
    set((state) => ({
      tasks: state.tasks.map((t) => (t.id === id ? { ...t, status: "error", error } : t)),
    })),
  cancelTask: (id) =>
    set((state) => ({
      tasks: state.tasks.map((t) => {
        if (t.id !== id) return t;
        t.cancel?.();
        return { ...t, status: "canceled" };
      }),
    })),
  clearFinished: () =>
    set((state) => ({
      tasks: state.tasks.filter((t) => t.status === "queued" || t.status === "running"),
    })),
}));
