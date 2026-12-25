import { expect, test } from "@playwright/test";
import { openScreen, staffState } from "../staff.ts";

// Filter tabs (issue 1517): switching a tab must not remount the list under it, or open dialogs
// and half-filled forms lose their state. The same DOM node must still be there after a switch;
// a remount would replace it. Every tab controls the one panel, labelled by the selected tab.

test.use({ storageState: staffState("owner") });

for (const screen of ["/order-queue", "/products-overview", "/seo"]) {
  test(`${screen}: a tab switch keeps the list mounted`, async ({ page }) => {
    await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
    await openScreen(page, screen);
    const tablist = page.locator("main [role=tablist]").first();
    const tabs = tablist.getByRole("tab");
    const panelId = await tabs.first().getAttribute("aria-controls");
    expect(panelId).toBeTruthy();
    const panel = page.locator(`[id="${panelId}"]`);
    await expect(panel).toHaveAttribute("role", "tabpanel");

    // Keep a reference to what the panel shows now, once its list is there ("…" until then: the
    // list arriving changes the panel too).
    await expect(tablist).not.toContainText("…");
    await panel.evaluate((p) => {
      (window as unknown as { kept: Element | null }).kept = p.firstElementChild;
    });

    await tabs.nth(1).click();
    await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
    await expect(panel).toHaveAttribute("aria-labelledby", (await tabs.nth(1).getAttribute("id"))!);
    await expect
      .poll(() =>
        panel.evaluate((p) => {
          const kept = (window as unknown as { kept: Element | null }).kept;
          return !!kept && kept.isConnected && p.firstElementChild === kept;
        }),
      )
      .toBe(true);
    // Every tab names the one panel.
    const controls = await tabs.evaluateAll((all) =>
      all.map((t) => t.getAttribute("aria-controls")),
    );
    expect(new Set(controls)).toEqual(new Set([panelId]));
  });
}
