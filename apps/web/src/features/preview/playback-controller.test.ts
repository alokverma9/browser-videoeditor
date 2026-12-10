import type { SequenceView } from "@frameforge/schemas";
import { beforeEach, describe, expect, it } from "vitest";
import { AudioEngine } from "../../audio/audio-engine.js";
import { TICKS_PER_SECOND } from "../../audio/mixer-core.js";
import { PlaybackController, ticksPerFrame } from "./playback-controller.js";
import { usePlaybackStore } from "./playback-store.js";

const mockSeq: SequenceView = {
  id: "01900000-0000-7000-8000-000000000001",
  name: "Test Seq",
  timebase: { num: 30, den: 1 },
  width: 1920,
  height: 1080,
  duration: 10 * TICKS_PER_SECOND,
  tracks: [],
};

describe("PlaybackController", () => {
  beforeEach(() => {
    usePlaybackStore.setState({
      playheadTick: 0,
      playing: false,
      playbackRate: 1,
      metrics: { fps: 0, droppedFrames: 0, renderedFrames: 0, frameTimeMs: 0 },
    });
  });

  it("seeks, steps frames, and handles J/K/L shuttle rates", async () => {
    const controller = new PlaybackController(new AudioEngine());
    controller.setSequence(mockSeq);

    controller.stepFrames(1);
    expect(usePlaybackStore.getState().playheadTick).toBe(ticksPerFrame({ num: 30, den: 1 }));

    await controller.shuttleForward();
    expect(usePlaybackStore.getState().playing).toBe(true);
    expect(usePlaybackStore.getState().playbackRate).toBe(1);

    await controller.shuttleForward();
    expect(usePlaybackStore.getState().playbackRate).toBe(2);

    await controller.shuttleReverse();
    expect(usePlaybackStore.getState().playbackRate).toBe(-1);

    controller.shuttleStop();
    expect(usePlaybackStore.getState().playing).toBe(false);
    controller.dispose();
  });

  it("tracks dropped frames when audio clock skips ahead by multiple frames", async () => {
    let fakeTimeSec = 0;
    const fakeAudio = {
      init: async () => {},
      setDurationTicks: () => {},
      play: async () => {},
      pause: () => {},
      seek: () => {},
      setRate: () => {},
      isPlaying: () => true,
      getPlaybackRate: () => 1,
      getCurrentTick: () => Math.round(fakeTimeSec * TICKS_PER_SECOND),
      dispose: () => {},
    } as unknown as AudioEngine;

    const controller = new PlaybackController(fakeAudio);
    controller.setSequence(mockSeq);
    await controller.play(1);

    // Frame 0
    fakeTimeSec = 0;
    controller.tickOnce(0);
    // Jump forward by 5 frames (1/6 sec = 5 frames at 30fps -> 4 frames skipped)
    fakeTimeSec = 5 / 30;
    controller.tickOnce(166);

    const metrics = usePlaybackStore.getState().metrics;
    expect(metrics.renderedFrames).toBe(2);
    expect(metrics.droppedFrames).toBe(4);
    controller.dispose();
  });
});
