import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extensionScreens, openScreen, staffState } from "../staff.ts";

// axe on every admin extension screen (issue 853), as the Owner, who can open all of them. Only
// <main>, the screen itself, scanned once it has loaded. Serious and critical violations fail the
// test, except those in KNOWN. Rules as in the storefront suite (WCAG 2 A/AA + best practice);
// colour contrast is left to the token checks.
//
// Medusa core UI is outside this scan and has known findings (issue 1517), one line each:
// - top bar icon buttons have no accessible name (button-name): core layout, outside <main>
// - login page password field has no label: core page, not an extension screen
// - Profile page actions menu trigger has no name (button-name): core page, not an extension screen

const axeSource = readFileSync(
  createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
  "utf8",
);

/** "<screen> <rule id>" pairs allowed to fail for now, each with a reason and an issue. */
const KNOWN = new Set<string>([]);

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

// 390 px: a phone, where wide tables scroll inside their own box.
for (const width of [1440, 390]) {
  test(`no serious or critical axe violations on the admin extension screens (${width} px)`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
    const found: Record<string, Finding[]> = {};
    for (const screen of extensionScreens()) {
      // Opened inside the app, like a click in the menu, and scanned once its data has loaded.
      await openScreen(page, screen);
      const fresh = (await seriousViolations(page)).filter(
        (f) => !KNOWN.has(`${screen} ${f.rule}`),
      );
      if (fresh.length) found[screen] = fresh;
    }
    // Printed in full so the CI log is the list to work from.
    if (Object.keys(found).length) console.log(JSON.stringify(found, null, 2));
    expect(found).toEqual({});
  });
}
