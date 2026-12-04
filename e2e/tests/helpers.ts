import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Page } from "@playwright/test";

// Shared steps for the cart and checkout journeys (mock Store API).

/** Add from the product page: phones use the sticky bar, desktop the buy box. */
export async function addFromProductPage(
  page: Page,
  path: string,
  isMobile: boolean,
  label = "Add to cart",
) {
  await page.goto(path);
  const buttons = page.getByRole("button", { name: label, exact: true });
  await (isMobile ? buttons.last() : buttons.first()).click();
  // The drawer opens once the server action has added the line.
  const drawer = page.getByRole("dialog");
  await drawer.waitFor();
  return drawer;
}

// axe-core, run inside the page (page.evaluate is not subject to the site's CSP).
const axeSource = readFileSync(
  createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
  "utf8",
);

export interface AxeViolation {
  id: string;
  impact: string | null;
  nodes: string[];
}

/**
 * axe violations on the current page: WCAG 2 A/AA and best practice (issue 799).
 * Colour contrast is checked only on request: the light theme carries Figma's exact muted,
 * success and danger colours, which are below AA (owner, 4 Dec 2026, issue 933). Dark mode
 * keeps the contrast-safe values, so theme.spec.ts still checks it.
 */
export async function axeViolations(
  page: Page,
  { contrast = false }: { contrast?: boolean } = {},
): Promise<AxeViolation[]> {
  // Metadata is streamed: after a server action re-renders the page, the title can be absent for
  // a moment (seen on CI). Scan the settled page.
  await page.waitForFunction(() => document.title !== "");
  await page.evaluate(axeSource);
  return page.evaluate(async (contrast) => {
    type Result = { id: string; impact: string | null; nodes: { target: unknown[] }[] };
    const axe = (
      window as unknown as {
        axe: { run(c: Document, o: object): Promise<{ violations: Result[] }> };
      }
    ).axe;
    const { violations } = await axe.run(document, {
      runOnly: {
        type: "tag",
        values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"],
      },
      rules: { "color-contrast": { enabled: contrast } },
    });
    return violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      nodes: v.nodes.slice(0, 5).map((n) => n.target.join(" ")),
    }));
  }, contrast);
}
