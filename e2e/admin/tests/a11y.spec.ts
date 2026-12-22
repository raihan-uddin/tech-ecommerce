import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extensionScreens, staffState } from "../staff.ts";

// axe on every admin extension screen (issue 853), as the Owner, who can open all of them. Only
// <main>, the screen itself: Medusa's own top bar and menu are not our code (their findings are
// listed in issue 1517). Serious and critical violations fail the test, except those in
// KNOWN, which wait for that issue. Rules as in the storefront suite (WCAG 2 A/AA + best
// practice); colour contrast is left to the token checks.

const axeSource = readFileSync(
  createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
  "utf8",
);

/** "<screen> <rule id>" pairs waiting for issue 1517. Remove each when fixed. */
const KNOWN = new Set<string>([
  // Filter tabs with no tab panels: aria-controls names nothing.
  "/order-queue aria-valid-attr-value",
  "/products-overview aria-valid-attr-value",
  "/seo aria-valid-attr-value",
  // Radix Select trigger points at its closed list.
  "/settings/activity-log aria-valid-attr-value",
]);

type Finding = { rule: string; impact: string; nodes: string[] };

async function seriousViolations(page: Page): Promise<Finding[]> {
  await page.evaluate(axeSource);
  return page.evaluate(async () => {
    type Result = { id: string; impact: string | null; nodes: { target: unknown[] }[] };
    const axe = (
      window as unknown as {
        axe: { run(c: Element, o: object): Promise<{ violations: Result[] }> };
      }
    ).axe;
    const { violations } = await axe.run(document.querySelector("main")!, {
      runOnly: {
        type: "tag",
        values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"],
      },
      rules: { "color-contrast": { enabled: false } },
    });
    return violations
      .filter((v) => v.impact === "serious" || v.impact === "critical")
      .map((v) => ({
        rule: v.id,
        impact: v.impact!,
        nodes: v.nodes.slice(0, 5).map((n) => n.target.join(" ")),
      }));
  });
}

test.use({ storageState: staffState("owner") });

test("no serious or critical axe violations on the admin extension screens", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  const found: Record<string, Finding[]> = {};
  for (const screen of extensionScreens()) {
    // Opened inside the app, like a click in the menu: one page load for the whole run.
    await page.evaluate((path) => {
      history.pushState({}, "", path);
      dispatchEvent(new PopStateEvent("popstate"));
    }, `/app${screen}`);
    await expect(page.getByRole("heading", { level: 1 }).first(), screen).toBeVisible();
    await page.waitForLoadState("networkidle");
    const fresh = (await seriousViolations(page)).filter((f) => !KNOWN.has(`${screen} ${f.rule}`));
    if (fresh.length) found[screen] = fresh;
  }
  // Printed in full so the CI log is the list to work from.
  if (Object.keys(found).length) console.log(JSON.stringify(found, null, 2));
  expect(found).toEqual({});
});
