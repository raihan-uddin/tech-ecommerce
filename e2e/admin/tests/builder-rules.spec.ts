import { expect, test } from "@playwright/test";
import { openScreen, staffState } from "../staff.ts";

// Builder rules (issue 566, Figma B15): CCTV and Installation tabs, the Guards panel, the
// installation preview and "Test a build", which runs the shop's engine on the rules on the
// screen and saves nothing. The seeded shop has no builder products, so the engine answers
// with an incomplete package and says why: the screen must show that answer.

test.describe("Builder rules", () => {
  test.use({ storageState: staffState("owner") });

  test("Owner: tabs, storage table, Guards, preview, and Test a build", async ({ page }) => {
    await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
    await openScreen(page, "/builder-rules");
    const main = page.locator("main");
    await expect(main.getByRole("heading", { level: 1, name: "Builder rules" })).toBeVisible();

    // CCTV tab: the storage table works out GB per day from the bitrate (2 Mbps → 21.6 GB).
    await expect(main.getByRole("tab", { name: "CCTV" })).toHaveAttribute("aria-selected", "true");
    await expect(main.getByTestId("gb-day-2")).toHaveText("→ 21.6");
    await main.getByLabel("2 MP camera").fill("4");
    await expect(main.getByTestId("gb-day-2")).toHaveText("→ 43.2");
    await expect(main.getByText("HD analog cameras → XVR / DVR only")).toBeVisible();
    await expect(main.getByRole("button", { name: "Save changes" })).toBeEnabled();

    // Guards are on every tab.
    await expect(main.getByTestId("builder-guards")).toContainText(
      "Checkout is blocked while a red compatibility check fails",
    );

    // Installation tab: bands as ranges, the extras, the preview and the example-values note.
    await main.getByRole("tab", { name: "Installation prices" }).click();
    await expect(main.getByTestId("band-range-0")).toHaveText("Up to ৳15,000");
    await expect(main.getByTestId("band-range-1")).toHaveText("৳15,001 – ৳30,000");
    await expect(main.getByText("Extra charges (added on top)")).toBeVisible();
    await expect(
      main.getByText("Example values — set your real bands before launch."),
    ).toBeVisible();
    const preview = main.getByTestId("install-preview");
    await expect(preview).toContainText("Home 4-camera package", { timeout: 15_000 });
    await expect(preview).toContainText("Office 16-camera package");

    // Test a build: the engine's answer for the chosen answers, with its checks.
    await main.getByRole("button", { name: "Test a build" }).click();
    const drawer = page.getByRole("dialog", { name: "Test a build" });
    await expect(drawer).toBeVisible();
    await drawer.getByLabel("Indoor cameras").fill("3");
    await drawer.getByLabel("Outdoor cameras").fill("1");
    const answer = page.waitForResponse(
      (r) => r.url().endsWith("/admin/builder/cctv/run") && r.request().method() === "POST",
    );
    await drawer.getByRole("button", { name: "Run the builder" }).click();
    const res = await answer;
    expect(res.status()).toBe(200);
    const sent = res.request().postDataJSON() as {
      settings: { bitrate_mbps: Record<string, number> };
      evaluate: { answers: { cameras: { indoor: number; outdoor: number } } };
    };
    // The unsaved 4 Mbps from the CCTV tab is what the engine was given.
    expect(sent.settings.bitrate_mbps["2"]).toBe(4);
    expect(sent.evaluate.answers.cameras).toEqual({ indoor: 3, outdoor: 1 });
    const result = drawer.getByTestId("builder-test-result");
    await expect(result).toBeVisible();
    await expect(result.getByRole("region", { name: "Checks" })).toBeVisible();
    const body = (await res.json()) as { results: { status: string; checks: unknown[] }[] };
    expect(body.results[0]!.checks.length).toBeGreaterThan(0);
    await expect(result.locator("li").first()).toBeVisible();

    // Nothing was saved: the stored value is still 2 Mbps.
    const stored = await page.request.get("/admin/settings/builder");
    expect(
      ((await stored.json()) as { value: { bitrate_mbps: Record<string, number> } }).value
        .bitrate_mbps["2"],
    ).toBe(2);
  });

  test.describe("Manager (settings.view, no builder.edit)", () => {
    test.use({ storageState: staffState("manager") });

    test("reads the rules and may test a build, but cannot save", async ({ page }) => {
      await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
      await openScreen(page, "/builder-rules");
      const main = page.locator("main");
      await expect(main.getByRole("heading", { level: 1, name: "Builder rules" })).toBeVisible();
      await expect(main.getByRole("button", { name: "Save changes" })).toHaveCount(0);
      await expect(main.getByLabel("2 MP camera")).toBeDisabled();
      await expect(main.getByRole("button", { name: "Test a build" })).toBeVisible();
    });
  });
});
