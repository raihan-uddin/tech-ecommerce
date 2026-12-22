import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { extensionScreens, NO_ACCESS, openScreen, ROLES, staffState } from "../staff.ts";

// One smoke per staff role (issue 853). What a role may open comes from the backend's RBAC
// (GET /admin/me/permissions → hidden_menu, built by hiddenMenu() in lib/rbac/menu.ts from the
// route table). The test checks the admin keeps to it: the menu never offers a hidden screen,
// each allowed screen opens, and each hidden one shows the "no access" notice. That every
// extension screen has a menu entry is checked by the backend unit test on MENU_PAGES.

const matrix = JSON.parse(
  readFileSync(
    new URL("../../../packages/permissions/default-matrix.json", import.meta.url),
    "utf8",
  ),
) as { roles: Record<string, { permissions: string[] }> };

type Me = { role: string; permissions: string[]; hidden_menu: string[] };

for (const role of ROLES) {
  test.describe(role, () => {
    test.use({ storageState: staffState(role) });

    test(`${role} sees only the screens its role allows`, async ({ page }) => {
      test.setTimeout(90_000);
      const permissions = page.waitForResponse((r) => r.url().includes("/admin/me/permissions"));
      await page.goto("/app/products", { waitUntil: "domcontentloaded" });
      const me = (await (await permissions).json()) as Me;
      // The right user, with at least the role's matrix keys (the server may add implied ones).
      expect(me.role).toBe(role);
      expect(me.permissions).toEqual(expect.arrayContaining(matrix.roles[role]!.permissions));
      const hidden = new Set(me.hidden_menu);
      const screens = extensionScreens();

      // Menu: no link to a hidden screen, in the main menu or the settings menu. The links are
      // hidden by a style added once the keys arrive, so poll: a link that stays is a failure.
      for (const menu of ["/app/products", "/app/settings/profile"]) {
        if (menu !== "/app/products") await page.goto(menu, { waitUntil: "domcontentloaded" });
        await expect(page.locator('a[href="/app/settings"]:visible').first()).toBeVisible();
        await expect
          .poll(async () => {
            const shown = await page
              .locator('a[href^="/app/"]:visible')
              .evaluateAll((links) => links.map((a) => a.getAttribute("href")!.slice(4)));
            return shown.filter((href) => screens.includes(href) && hidden.has(href));
          }, `${menu}: menu links hidden from ${role}`)
          .toEqual([]);
      }

      for (const screen of screens) {
        await openScreen(page, screen);
        const notice = page.getByText(NO_ACCESS);
        if (hidden.has(screen)) {
          await expect.soft(notice, `${screen} should be refused for ${role}`).toBeVisible();
        } else {
          await expect.soft(notice, `${screen} should open for ${role}`).toBeHidden();
          await expect(page.locator("main h1").first(), screen).toBeVisible();
        }
      }
    });
  });
}
