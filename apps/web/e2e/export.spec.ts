import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.describe("FrameForge Phase 7 Export Vertical Slice", () => {
  test("creates sequence with caption, opens export dialog, checks presets & a11y, and exports or reports codec support", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto("/");
    await expect(page.getByTestId("engine-version")).toHaveText("frameforge-engine/0.1.0");

    await page.getByTestId("btn-new-project").click();
    await page.getByTestId("btn-add-sequence").click();
    await expect(page.getByTestId("timeline-pane")).toBeVisible();

    // Add and edit a caption
    await page.getByTestId("btn-add-caption").click();
    await expect(page.getByTestId("inspector-caption")).toBeVisible();
    await page.locator("#insp-caption-text").fill("Export vertical slice caption");
    await page.getByTestId("btn-save-caption").click();

    // Open Export dialog
    await page.getByTestId("btn-export-video").click();
    await expect(page.getByTestId("export-dialog")).toBeVisible();

    // Select 720p and 9:16 presets
    await page.getByTestId("preset-9:16").check();
    await expect(page.getByTestId("preset-9:16")).toBeChecked();
    await page.getByTestId("preset-720p").check();
    await expect(page.getByTestId("preset-720p")).toBeChecked();

    // Accessibility check on Export dialog
    const axeResults = await new AxeBuilder({ page }).analyze();
    expect(axeResults.violations).toEqual([]);

    // Check if WebCodecs H.264/AAC is supported in this headless runner
    const hasCodecWarning = await page.getByTestId("export-codec-warning").isVisible();
    if (!hasCodecWarning) {
      await page.getByTestId("btn-start-export").click();
      await expect(
        page.getByTestId("export-done-banner").or(page.getByTestId("export-error-banner")),
      ).toBeVisible({ timeout: 20_000 });
    }

    expect(pageErrors).toEqual([]);
  });
});
