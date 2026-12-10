import { expect, test } from "@playwright/test";

test.describe("WebGPU Compositor Golden Frames", () => {
  test("renders layered blend, crop, and caption texture within tolerance", async ({ page }) => {
    await page.goto("/__gpu-test");
    await expect(page.getByTestId("gpu-status")).not.toHaveText("running", { timeout: 15_000 });

    const status = await page.getByTestId("gpu-status").textContent();
    if (status === "unavailable") {
      // Headless environment without SwiftShader/Vulkan adapter; skip cleanly with note
      test.skip(true, "No WebGPU adapter available in this headless environment");
      return;
    }

    expect(status).toBe("done");
    const raw = await page.getByTestId("gpu-result").textContent();
    expect(raw).not.toBeNull();
    const parsed = JSON.parse(raw ?? "{}") as {
      centerBlendRgba: [number, number, number, number];
      croppedEdgeRgba: [number, number, number, number];
      captionCenterRgba: [number, number, number, number];
    };

    // Center: 50% green over 100% red => (~128, ~128, 0, 255)
    expect(Math.abs(parsed.centerBlendRgba[0] - 128)).toBeLessThanOrEqual(6);
    expect(Math.abs(parsed.centerBlendRgba[1] - 128)).toBeLessThanOrEqual(6);
    expect(parsed.centerBlendRgba[2]).toBeLessThanOrEqual(4);
    expect(parsed.centerBlendRgba[3]).toBeGreaterThanOrEqual(250);

    // Cropped left edge: pure red (255, 0, 0, 255)
    expect(parsed.croppedEdgeRgba[0]).toBeGreaterThanOrEqual(250);
    expect(parsed.croppedEdgeRgba[1]).toBeLessThanOrEqual(4);
    expect(parsed.croppedEdgeRgba[2]).toBeLessThanOrEqual(4);

    // Caption center should be non-black (has pill background + text)
    const capSum =
      parsed.captionCenterRgba[0] + parsed.captionCenterRgba[1] + parsed.captionCenterRgba[2];
    expect(capSum).toBeGreaterThan(15);
  });
});
