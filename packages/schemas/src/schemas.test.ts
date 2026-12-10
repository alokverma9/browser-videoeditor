import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ENGINE_PROTOCOL_VERSION,
  EngineEventSchema,
  EngineRequestSchema,
  EngineResponseSchema,
  ProjectFileSchema,
} from "./index.js";

describe("ProjectFileSchema", () => {
  it("validates the v1 timeline fixture", () => {
    const fixturePath = resolve(
      import.meta.dirname,
      "../../../fixtures/schema/v1/timeline-project.json",
    );
    const raw = JSON.parse(readFileSync(fixturePath, "utf8")) as unknown;
    const parsed = ProjectFileSchema.safeParse(raw);
    expect(parsed.success).toBe(true);
  });

  it("rejects unsupported schema versions", () => {
    const res = ProjectFileSchema.safeParse({
      schema_version: 2,
      id: "0193a1f2-0000-7000-8000-000000000001",
      name: "Bad",
      assets: {},
      sequences: [],
      settings: { default_sequence_id: null, audio_sample_rate: 48000 },
    });
    expect(res.success).toBe(false);
  });
});

describe("Engine RPC schemas", () => {
  it("validates dispatch requests and rejects wrong protocolVersion", () => {
    const valid = EngineRequestSchema.safeParse({
      protocolVersion: ENGINE_PROTOCOL_VERSION,
      id: "req-1",
      type: "dispatch",
      ops: [
        {
          op: "create_sequence",
          seq_id: "0193a1f2-0000-7000-8000-000000000002",
          settings: {
            name: "Main",
            timebase: { num: 30, den: 1 },
            width: 1920,
            height: 1080,
          },
        },
      ],
    });
    expect(valid.success).toBe(true);

    const wrongVersion = EngineRequestSchema.safeParse({
      protocolVersion: 99,
      id: "req-1",
      type: "ping",
    });
    expect(wrongVersion.success).toBe(false);
  });

  it("validates response and event messages", () => {
    const resp = EngineResponseSchema.safeParse({
      protocolVersion: ENGINE_PROTOCOL_VERSION,
      kind: "response",
      id: "req-1",
      type: "pong",
      version: "frameforge-engine/0.1.0",
    });
    expect(resp.success).toBe(true);

    const evt = EngineEventSchema.safeParse({
      protocolVersion: ENGINE_PROTOCOL_VERSION,
      kind: "event",
      event: "ready",
      version: "frameforge-engine/0.1.0",
    });
    expect(evt.success).toBe(true);
  });
});
