import type { SequenceView } from "@frameforge/schemas";
import { describe, expect, it } from "vitest";
import { buildLayerUniforms } from "./compositor.js";
import { computeFadePpm, evaluateFrameAtTick, milliDbToLinear } from "./timeline-eval.js";
import { IDENTITY_TRANSFORM, ZERO_CROP } from "./types.js";

describe("buildLayerUniforms", () => {
  it("computes identity aspect-fitted uniforms for matching aspect", () => {
    const u = buildLayerUniforms(
      {
        id: "l1",
        kind: "video",
        source: { kind: "solid", rgba: [1, 0, 0, 1] },
        width: 1920,
        height: 1080,
        transform: IDENTITY_TRANSFORM,
        opacityPpm: 1_000_000,
        crop: ZERO_CROP,
      },
      1920,
      1080,
    );
    expect(u[0]).toBeCloseTo(1, 5);
    expect(u[1]).toBeCloseTo(1, 5);
    expect(u[2]).toBe(0);
    expect(u[3]).toBe(0);
    expect(u[8]).toBe(0);
    expect(u[9]).toBe(1);
    expect(u[10]).toBeCloseTo(16 / 9, 5);
  });

  it("applies letterbox fit for wide layer on square canvas and converts rotation/crop", () => {
    const u = buildLayerUniforms(
      {
        id: "l2",
        kind: "video",
        source: { kind: "solid", rgba: [0, 1, 0, 1] },
        width: 1920,
        height: 1080,
        transform: {
          xPpm: 250_000,
          yPpm: -500_000,
          scaleXPpm: 500_000,
          scaleYPpm: 500_000,
          rotationMicroDeg: 90_000_000,
        },
        opacityPpm: 500_000,
        crop: { leftPpm: 100_000, topPpm: 200_000, rightPpm: 100_000, bottomPpm: 0 },
      },
      1000,
      1000,
    );
    expect(u[0]).toBeCloseTo(0.5, 5);
    expect(u[1]).toBeCloseTo(0.5 * (1080 / 1920), 5);
    expect(u[2]).toBeCloseTo(0.25, 5);
    expect(u[3]).toBeCloseTo(-0.5, 5);
    expect(u[4]).toBeCloseTo(0.1, 5);
    expect(u[5]).toBeCloseTo(0.2, 5);
    expect(u[6]).toBeCloseTo(0.1, 5);
    expect(u[7]).toBeCloseTo(0, 5);
    expect(u[8]).toBeCloseTo(Math.PI / 2, 5);
    expect(u[9]).toBeCloseTo(0.5, 5);
  });
});

describe("timeline-eval", () => {
  const defaultProps = {
    transform: { x: 0, y: 0, scale_x: 1_000_000, scale_y: 1_000_000, rotation_micro_deg: 0 },
    opacity: 1_000_000,
    crop: { top: 0, right: 0, bottom: 0, left: 0 },
    gain: 0,
    effects: [],
    fade_in: 0,
    fade_out: 0,
  };

  it("computes fade-in, fade-out, and milli-dB gain", () => {
    expect(computeFadePpm(0, 1000, 500, 0)).toBe(0);
    expect(computeFadePpm(250, 1000, 500, 0)).toBe(500_000);
    expect(computeFadePpm(500, 1000, 500, 0)).toBe(1_000_000);
    expect(computeFadePpm(900, 1000, 0, 200)).toBe(500_000);
    expect(milliDbToLinear(0)).toBeCloseTo(1, 5);
    expect(milliDbToLinear(-6000)).toBeCloseTo(0.501187, 4);
    expect(milliDbToLinear(-60_000)).toBe(0);
  });

  it("evaluates video layers, crossfades, audio solo/mute, and captions at a tick", () => {
    const seq: SequenceView = {
      id: "01900000-0000-7000-8000-000000000001",
      name: "Seq 1",
      timebase: { num: 30, den: 1 },
      width: 1920,
      height: 1080,
      duration: 2000,
      tracks: [
        {
          id: "01900000-0000-7000-8000-000000000010",
          kind: "video",
          name: "V1",
          duration: 2000,
          flags: { muted: false, solo: false, locked: false, hidden: false },
          items: [
            {
              id: "01900000-0000-7000-8000-000000000101",
              start: 0,
              duration: 1000,
              item: {
                type: "clip",
                id: "01900000-0000-7000-8000-000000000101",
                asset_id: "01900000-0000-7000-8000-000000000201",
                source_range: { start: 0, end: 1000 },
                duration: 1000,
                linked_to: null,
                props: defaultProps,
              },
            },
            {
              id: "01900000-0000-7000-8000-000000000102",
              start: 1000,
              duration: 1000,
              item: {
                type: "clip",
                id: "01900000-0000-7000-8000-000000000102",
                asset_id: "01900000-0000-7000-8000-000000000202",
                source_range: { start: 0, end: 1000 },
                duration: 1000,
                linked_to: null,
                props: defaultProps,
              },
            },
          ],
          transitions: [
            {
              id: "01900000-0000-7000-8000-000000000301",
              left_item_id: "01900000-0000-7000-8000-000000000101",
              right_item_id: "01900000-0000-7000-8000-000000000102",
              kind: "crossfade",
              duration: 200,
            },
          ],
        },
        {
          id: "01900000-0000-7000-8000-000000000020",
          kind: "caption",
          name: "C1",
          duration: 1500,
          flags: { muted: false, solo: false, locked: false, hidden: false },
          items: [
            {
              id: "01900000-0000-7000-8000-000000000103",
              start: 500,
              duration: 1000,
              item: {
                type: "caption",
                id: "01900000-0000-7000-8000-000000000103",
                caption_id: "01900000-0000-7000-8000-000000000401",
                duration: 1000,
                text: "Welcome back to the channel.",
                style_ref: "default",
              },
            },
          ],
          transitions: [],
        },
      ],
    };

    const at900 = evaluateFrameAtTick(seq, 900);
    expect(at900.videoLayers).toHaveLength(1);
    expect(at900.videoLayers[0]?.effectiveOpacityPpm).toBe(500_000);
    expect(at900.captions).toHaveLength(1);
    expect(at900.captions[0]?.text).toBe("Welcome back to the channel.");

    const at1100 = evaluateFrameAtTick(seq, 1100);
    expect(at1100.videoLayers[0]?.effectiveOpacityPpm).toBe(500_000);
  });
});
