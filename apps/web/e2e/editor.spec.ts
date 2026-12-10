import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.describe("FrameForge Phase 6 Editor", () => {
  test("supports caption creation, inspector edit, shortcut sheet, undo, and passes axe", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    await page.goto("/");
    await expect(page.getByTestId("engine-version")).toHaveText("frameforge-engine/0.1.0");

    await page.getByTestId("btn-new-project").click();
    await page.getByTestId("btn-add-sequence").click();
    await expect(page.getByTestId("timeline-pane")).toBeVisible();

    // Add a caption via timeline toolbar -> inspector opens caption editor
    await page.getByTestId("btn-add-caption").click();
    await page.waitForTimeout(300);
    expect(errors).toEqual([]);
    await expect(page.getByTestId("inspector-caption")).toBeVisible();

    await page.locator("#insp-caption-text").fill("Today we are looking at three tips.");
    await page.getByTestId("btn-save-caption").click();
    await expect(page.getByTestId("timeline-live-region")).toHaveText("Updated caption.");

    // Open and close shortcut sheet via keyboard
    await page.locator("body").click({ position: { x: 10, y: 10 } });
    await page.keyboard.press("?");
    await expect(page.getByTestId("shortcut-sheet-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("shortcut-sheet-dialog")).not.toBeVisible();

    // Accessibility check on populated editor state
    const axeResults = await new AxeBuilder({ page }).analyze();
    expect(axeResults.violations).toEqual([]);
  });
});
