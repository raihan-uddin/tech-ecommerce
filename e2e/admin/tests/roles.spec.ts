import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { extensionScreens, ROLES, staffState } from "../staff.ts";

// One smoke per staff role (issue 853): the role opens every admin extension screen and sees the
// screen only where its keys allow it, else the "no access" notice; the menu never offers a screen
// the role cannot open. The keys each screen needs are written out here, from each page's gate
// (apps/backend/src/admin/routes), and checked against the role matrix the backend seeds.

const NO_ACCESS = "Your role cannot open this page. Ask the Owner if you need it.";

/** Screen → the keys that open it (any one is enough). Every screen must be listed. */
const NEEDS: Record<string, string[]> = {
  "/attributes": ["catalogue.view"],
  "/brands": ["catalogue.view"],
  "/builder-rules": ["settings.view"],
  "/campaign-pages": ["content.view", "settings.view"],
  "/comparisons": ["catalogue.view"],
  "/demand": ["demand.view"],
  "/home-banners": ["content.view", "settings.view"],
  "/media": ["media.view"],
  "/order-queue": ["orders.view"],
  "/products-overview": ["catalogue.view"],
  "/redirects": ["content.view"],
  "/reviews": ["reviews.moderate"],
  "/seo": ["content.view"],
  "/settings/activity-log": ["audit.view"],
  "/settings/business": ["settings.view", "content.publish", "integrations.keys.view_status"],
  "/settings/notifications": ["settings.view"],
  "/settings/staff-roles": ["staff.manage", "staff.invite_limited"],
  "/settings/theme": ["theme.view"],
  "/shop-by-need": ["content.view", "settings.view"],
  "/stock-count": ["stock.edit"],
};

const matrix = JSON.parse(
  readFileSync(
    new URL("../../../packages/permissions/default-matrix.json", import.meta.url),
    "utf8",
  ),
) as { roles: Record<string, { permissions: string[] }> };

test("every extension screen is in the table", () => {
  expect(Object.keys(NEEDS).sort()).toEqual(extensionScreens());
});

for (const role of ROLES) {
  test.describe(role, () => {
    test.use({ storageState: staffState(role) });

    test(`${role} sees only the screens its role allows`, async ({ page }) => {
      // The server agrees on who this is and holds at least the role's matrix keys (it may add
      // implied ones: the Owner also has staff.invite_limited). Access follows the server's keys.
      const permissions = page.waitForResponse((r) => r.url().includes("/admin/me/permissions"));
      await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
      const me = (await (await permissions).json()) as { role: string; permissions: string[] };
      expect(me.role).toBe(role);
      expect(me.permissions).toEqual(expect.arrayContaining(matrix.roles[role]!.permissions));
      const keys = new Set(me.permissions);
      const allowed = (screen: string) => NEEDS[screen]!.some((k) => keys.has(k));

      // Menu: a link to a screen the role cannot open is never shown (main menu and settings).
      for (const menu of ["/app/products", "/app/settings/profile"]) {
        await page.goto(menu, { waitUntil: "domcontentloaded" });
        // The Settings link is in both menus for every role: the menu has rendered.
        await expect(page.locator('a[href="/app/settings"]:visible').first()).toBeVisible();
        // The links are hidden once the role's keys arrive (a style added after the menu draws),
        // so poll: a link that never goes is a failure.
        await expect
          .poll(async () => {
            const shown = await page
              .locator('a[href^="/app/"]:visible')
              .evaluateAll((links) => links.map((a) => a.getAttribute("href")!.slice(4)));
            return shown.filter((href) => href in NEEDS && !allowed(href));
          }, `${menu}: menu links ${role} cannot open`)
          .toEqual([]);
      }

      // Each screen, opened inside the app (the role's keys are loaded once, above).
      for (const screen of extensionScreens()) {
        await page.evaluate((path) => {
          history.pushState({}, "", path);
          dispatchEvent(new PopStateEvent("popstate"));
        }, `/app${screen}`);
        const notice = page.getByText(NO_ACCESS);
        if (allowed(screen)) {
          await expect(page.getByRole("heading", { level: 1 }).first(), screen).toBeVisible();
          await expect(notice, `${screen} should open for ${role}`).toBeHidden();
        } else {
          await expect(notice, `${screen} should be refused for ${role}`).toBeVisible();
        }
      }
    });
  });
}
