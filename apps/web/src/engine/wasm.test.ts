import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { initSync, ping } from "../wasm/pkg/ff_wasm.js";

describe("ff-wasm engine", () => {
  it("loads the compiled WASM module and responds to ping", () => {
    const wasmPath = resolve(import.meta.dirname, "../wasm/pkg/ff_wasm_bg.wasm");
    const wasmBytes = readFileSync(wasmPath);
    initSync({ module: wasmBytes });
    expect(ping()).toBe("frameforge-engine/0.1.0");
  });
});
