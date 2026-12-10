import { describe, expect, it } from "vitest";
import {
  AudioMasterClock,
  formatTickTimecode,
  mixAudioBlock,
  TICKS_PER_SECOND,
} from "./mixer-core.js";

describe("mixAudioBlock", () => {
  it("mixes overlapping clips with linear gain, fades, and clamping", () => {
    const left1 = new Float32Array([0.5, 0.5, 0.5, 0.5]);
    const left2 = new Float32Array([0.8, 0.8, 0.8, 0.8]);
    const outL = new Float32Array(4);
    const outR = new Float32Array(4);

    mixAudioBlock(
      [
        {
          id: "c1",
          startSample: 0,
          durationSamples: 4,
          linearGain: 1,
          fadeInSamples: 2,
          fadeOutSamples: 0,
          channels: [left1],
        },
        {
          id: "c2",
          startSample: 2,
          durationSamples: 4,
          linearGain: 1,
          fadeInSamples: 0,
          fadeOutSamples: 0,
          channels: [left2],
        },
      ],
      0,
      4,
      outL,
      outR,
    );

    // sample 0: fadeIn 0/2 => 0
    expect(outL[0]).toBeCloseTo(0, 5);
    // sample 1: fadeIn 1/2 => 0.25
    expect(outL[1]).toBeCloseTo(0.25, 5);
    // sample 2: 0.5 + 0.8 = 1.3 -> clamped to 1.0
    expect(outL[2]).toBeCloseTo(1, 5);
    expect(outR[2]).toBeCloseTo(1, 5);
  });
});

describe("AudioMasterClock", () => {
  it("stays within < 0.1 ms drift over 60 seconds of 128-sample 48 kHz quanta", () => {
    const clock = new AudioMasterClock();
    const sampleRate = 48_000;
    const quantum = 128;
    const totalQuanta = Math.floor((60 * sampleRate) / quantum); // 22,500 quanta = 60s

    clock.seek(0, 0);
    clock.play(0, 1);

    let maxDriftMs = 0;
    for (let q = 1; q <= totalQuanta; q++) {
      const sample = q * quantum;
      const audioTimeSec = sample / sampleRate;
      const expectedTick = Math.round((sample * TICKS_PER_SECOND) / sampleRate);
      const actualTick = clock.nowTick(audioTimeSec);
      const driftMs = Math.abs(actualTick - expectedTick) / (TICKS_PER_SECOND / 1000);
      if (driftMs > maxDriftMs) maxDriftMs = driftMs;
    }

    expect(maxDriftMs).toBeLessThan(0.1);
  });

  it("supports J/K/L shuttle rates and pause/seek", () => {
    const clock = new AudioMasterClock();
    clock.setDurationTicks(10 * TICKS_PER_SECOND);
    clock.seek(2 * TICKS_PER_SECOND, 10);
    clock.play(10, 2); // 2x forward
    expect(clock.nowTick(11)).toBe(4 * TICKS_PER_SECOND);

    clock.setRate(-1, 11); // 1x reverse
    expect(clock.nowTick(12)).toBe(3 * TICKS_PER_SECOND);

    clock.pause(12);
    expect(clock.nowTick(20)).toBe(3 * TICKS_PER_SECOND);
  });

  it("formats ticks as HH:MM:SS:FF timecode", () => {
    expect(formatTickTimecode(0, 30, 1)).toBe("00:00:00:00");
    expect(formatTickTimecode(TICKS_PER_SECOND + TICKS_PER_SECOND / 2, 30, 1)).toBe("00:00:01:15");
    expect(formatTickTimecode(65 * TICKS_PER_SECOND, 30, 1)).toBe("00:01:05:00");
  });
});
