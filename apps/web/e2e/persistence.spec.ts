import { expect, test } from "@playwright/test";

test.describe("FrameForge Phase 4 Local Persistence & Crash Safety", () => {
  test("persists project and edits across full page reload", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("engine-version")).toHaveText("frameforge-engine/0.1.0");

    await page.getByTestId("btn-new-project").click();
    await expect(page.getByTestId("project-name")).toHaveText("Untitled Project");

    await page.getByTestId("btn-add-sequence").click();
    await expect(page.getByTestId("sequence-count")).toHaveText("1 sequence");

    // Wait for autosave chip to flush (<= 1s)
    await expect(page.getByTestId("autosave-chip")).toContainText("Saved");

    // Reload and verify WAL recovery restores the project and sequence
    await page.reload();
    await expect(page.getByTestId("engine-version")).toHaveText("frameforge-engine/0.1.0");
    await expect(page.getByTestId("project-name")).toHaveText("Untitled Project");
    await expect(page.getByTestId("sequence-count")).toHaveText("1 sequence");
  });

  test("enforces single-writer Web Lock across two tabs with explicit takeover", async ({
    context,
  }) => {
    const page1 = await context.newPage();
    await page1.goto("/");
    await expect(page1.getByTestId("engine-version")).toHaveText("frameforge-engine/0.1.0");

    await page1.getByTestId("btn-new-project").click();
    await page1.getByTestId("btn-add-sequence").click();
    await expect(page1.getByTestId("autosave-chip")).toContainText("Saved");

    // Open second tab in the same browser context -> automatically opens same project read-only
    const page2 = await context.newPage();
    await page2.goto("/");
    await expect(page2.getByTestId("engine-version")).toHaveText("frameforge-engine/0.1.0");
    await expect(page2.getByTestId("readonly-banner")).toBeVisible();
    await expect(page2.getByTestId("btn-add-sequence")).toBeDisabled();

    // Explicit takeover in tab 2
    await page2.getByTestId("takeover-button").click();
    await page2.getByTestId("takeover-confirm").click();

    await expect(page2.getByTestId("readonly-banner")).toBeHidden();
    await expect(page2.getByTestId("btn-add-sequence")).toBeEnabled();
    await expect(page1.getByTestId("readonly-banner")).toBeVisible();
    await expect(page1.getByTestId("btn-add-sequence")).toBeDisabled();

    await page2.close();
    await page1.close();
  });

  test("enters safe mode after 2 consecutive unclean exits", async ({ page }) => {
    await page.addInitScript(() => {
      window.addEventListener("pagehide", (e) => e.stopImmediatePropagation(), true);
      window.addEventListener("beforeunload", (e) => e.stopImmediatePropagation(), true);
    });
    await page.goto("/");
    await expect(page.getByTestId("engine-version")).toHaveText("frameforge-engine/0.1.0");

    // Seed diagnostics.unclean_exits = 2 before next open
    await page.evaluate(async () => {
      await new Promise<void>((resolve, reject) => {
        const req = indexedDB.open("frameforge", 1);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction("diagnostics", "readwrite");
          tx.objectStore("diagnostics").put({ key: "unclean_exits", value: 2 });
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
        req.onerror = () => reject(req.error);
      });
    });

    await page.reload();
    await expect(page.getByTestId("safe-mode-badge")).toBeVisible();
  });
});
