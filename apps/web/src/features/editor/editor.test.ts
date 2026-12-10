import { describe, expect, it } from "vitest";
import { TICKS_PER_SECOND } from "../../audio/mixer-core.js";
import {
  dbToMilliDb,
  degToMicroDeg,
  microDegToDeg,
  milliDbToDb,
  percentToPpm,
  ppmToPercent,
  secondsToTicks,
  ticksToSeconds,
} from "./fixed-point-ui.js";

describe("fixed-point-ui conversions", () => {
  it("converts ppm <-> percent at the UI boundary", () => {
    expect(ppmToPercent(1_000_000)).toBe(100);
    expect(ppmToPercent(500_000)).toBe(50);
    expect(percentToPpm(25)).toBe(250_000);
  });

  it("converts micro-deg <-> deg and milli-dB <-> dB", () => {
    expect(microDegToDeg(45_000_000)).toBe(45);
    expect(degToMicroDeg(-90)).toBe(-90_000_000);

    expect(milliDbToDb(-6000)).toBe(-6);
    expect(dbToMilliDb(6)).toBe(6000);
    expect(dbToMilliDb(-100)).toBe(-60_000);
  });

  it("converts ticks <-> seconds", () => {
    expect(ticksToSeconds(TICKS_PER_SECOND * 2)).toBe(2);
    expect(secondsToTicks(0.5)).toBe(TICKS_PER_SECOND / 2);
  });
});
