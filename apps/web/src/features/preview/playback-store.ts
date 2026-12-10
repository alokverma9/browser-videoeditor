import { create } from "zustand";

export interface PlaybackMetrics {
  fps: number;
  droppedFrames: number;
  renderedFrames: number;
  frameTimeMs: number;
}

export interface PlaybackState {
  playheadTick: number;
  playing: boolean;
  playbackRate: number;
  gpuStatus: "initializing" | "ready" | "unavailable";
  gpuError: string | null;
  metrics: PlaybackMetrics;
  setPlayheadTick: (tick: number) => void;
  setPlaying: (playing: boolean, rate?: number) => void;
  setGpuStatus: (status: "initializing" | "ready" | "unavailable", error?: string | null) => void;
  setMetrics: (metrics: PlaybackMetrics) => void;
}

export const usePlaybackStore = create<PlaybackState>((set) => ({
  playheadTick: 0,
  playing: false,
  playbackRate: 1,
  gpuStatus: "initializing",
  gpuError: null,
  metrics: {
    fps: 0,
    droppedFrames: 0,
    renderedFrames: 0,
    frameTimeMs: 0,
  },
  setPlayheadTick: (playheadTick) => set({ playheadTick }),
  setPlaying: (playing, rate) =>
    set((s) => ({
      playing,
      playbackRate: rate ?? s.playbackRate,
    })),
  setGpuStatus: (gpuStatus, gpuError = null) => set({ gpuStatus, gpuError }),
  setMetrics: (metrics) => set({ metrics }),
}));
