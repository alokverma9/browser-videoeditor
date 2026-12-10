import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * Independent RFC 8785 (JCS) canonicalizer for integer/boolean/string/null/array/object JSON.
 * FrameForge persisted state forbids floats (ADR-0006), so numbers must be safe integers.
 */
function canonicalizeJcs(value: unknown): string {
  if (value === null) {
    return "null";
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value) || !Number.isInteger(value)) {
      throw new Error(`Non-integer number in canonical JCS: ${String(value)}`);
    }
    return Object.is(value, -0) ? "0" : String(value);
  }
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJcs(item)).join(",")}]`;
  }
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    // RFC 8785 sorts object property names by UTF-16 code units (standard JS `<` / `>`).
    const keys = Object.keys(obj).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const entries: string[] = [];
    for (const key of keys) {
      const prop = obj[key];
      if (prop !== undefined) {
        entries.push(`${JSON.stringify(key)}:${canonicalizeJcs(prop)}`);
      }
    }
    return `{${entries.join(",")}}`;
  }
  throw new Error(`Unsupported value type: ${typeof value}`);
}

function sha256ContentId(canonical: string): string {
  const digest = createHash("sha256").update(canonical, "utf8").digest("hex");
  return `sha256:${digest}`;
}

interface HashVector {
  name: string;
  input: unknown;
  canonical: string;
  sha256: string;
}

test("golden hash vectors match independent TS RFC 8785 JCS + SHA-256", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const raw = readFileSync(join(here, "hash-vectors.json"), "utf8");
  const parsed = JSON.parse(raw) as { vectors: HashVector[] };

  assert.ok(parsed.vectors.length > 0);
  for (const vec of parsed.vectors) {
    const canonical = canonicalizeJcs(vec.input);
    const hash = sha256ContentId(canonical);
    assert.equal(canonical, vec.canonical, `canonical mismatch for ${vec.name}`);
    assert.equal(hash, vec.sha256, `sha256 mismatch for ${vec.name}`);
  }
});
