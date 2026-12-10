import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.describe("FrameForge Phase 3 Smoke", () => {
  test("loads WASM engine, creates project, dispatches op, undoes, and passes axe + CSP", async ({
    page,
  }) => {
    const cspViolations: string[] = [];
    const pageErrors: string[] = [];

    await page.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", (e) => {
        (window as unknown as { __cspViolations?: string[] }).__cspViolations ??= [];
        (window as unknown as { __cspViolations: string[] }).__cspViolations.push(
          `${e.violatedDirective}: ${e.blockedURI}`,
        );
      });
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    const response = await page.goto("/");
    expect(response).not.toBeNull();
    const headers = response?.headers() ?? {};
    expect(headers["content-security-policy"]).toContain("'wasm-unsafe-eval'");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("no-referrer");

    // Engine worker boots and answers ping
    await expect(page.getByTestId("engine-version")).toHaveText("frameforge-engine/0.1.0");

    // Create in-memory project
    await page.getByTestId("btn-new-project").click();
    await expect(page.getByTestId("project-name")).toHaveText("Untitled Project");
    await expect(page.getByTestId("project-revision")).toHaveText("0");

    // Dispatch op batch (create_sequence + add_track + insert_gap)
    await page.getByTestId("btn-add-sequence").click();
    await expect(page.getByTestId("project-revision")).toHaveText("1");
    await expect(page.getByTestId("sequence-count")).toHaveText("1 sequence");

    // Undo
    await page.getByTestId("btn-undo").click();
    await expect(page.getByTestId("project-revision")).toHaveText("2");
    await expect(page.getByTestId("sequence-count")).toHaveText("0 sequences");

    // Verify zero CSP or page errors
    const collectedCsp = await page.evaluate(
      () => (window as unknown as { __cspViolations?: string[] }).__cspViolations ?? [],
    );
    cspViolations.push(...collectedCsp);
    expect(cspViolations).toEqual([]);
    expect(pageErrors).toEqual([]);

    // Accessibility scan (WCAG 2.2 AA)
    const axeResults = await new AxeBuilder({ page }).analyze();
    expect(axeResults.violations).toEqual([]);
  });

  test("renders desktop-required screen on narrow viewports and passes axe", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "FrameForge works on a desktop" }),
    ).toBeVisible();

    const axeResults = await new AxeBuilder({ page }).analyze();
    expect(axeResults.violations).toEqual([]);
  });
});
