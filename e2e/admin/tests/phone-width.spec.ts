import { expect, test, type Page } from "@playwright/test";
import { extensionScreens, openScreen, staffState } from "../staff.ts";

// On a phone (390 px) no admin extension screen scrolls sideways, on any of its tabs, in English
// and Bangla. A wide table scrolls inside its own box (components/scroll-table.tsx).

test.use({ storageState: staffState("owner"), viewport: { width: 390, height: 844 } });

/** What sticks out of <main> on the right: "" when nothing does, else the elements to look at. */
const tooWide = (page: Page) =>
  page.evaluate(() => {
    const main = document.querySelector("main")!;
    if (main.scrollWidth <= main.clientWidth + 1) return "";
    const edge = main.getBoundingClientRect().left + main.clientWidth + 1;
    const boxed = (el: Element) => {
      for (let p = el.parentElement; p && p !== main; p = p.parentElement) {
        if (getComputedStyle(p).overflowX !== "visible") return true;
      }
      return false;
    };
    const out = [...main.querySelectorAll("*")].filter(
      (el) => el.getBoundingClientRect().right > edge && !boxed(el),
    );
    const names = out
      .filter((el) => !out.some((other) => other !== el && el.contains(other)))
      .slice(0, 3)
      .map((el) => `<${el.tagName.toLowerCase()}> "${el.textContent!.trim().slice(0, 40)}"`);
    return `${main.scrollWidth} px: ${names.join(", ") || "no element found"}`;
  });

for (const lang of ["en", "bn"]) {
  test(`no admin extension screen scrolls sideways on a phone (${lang})`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
    const { user } = (await (await page.request.get("/admin/users/me")).json()) as {
      user: { id: string };
    };
    await page.evaluate(
      ([key, value]) => localStorage.setItem(key!, value!),
      [`technova.admin.lang.${user.id}`, lang],
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    const found: string[] = [];
    for (const screen of extensionScreens()) {
      await openScreen(page, screen);
      const tabs = page.locator("main").getByRole("tab");
      const count = await tabs.count();
      for (let i = 0; i < Math.max(count, 1); i++) {
        let where = screen;
        if (count) {
          where += ` › ${await tabs.nth(i).innerText()}`;
          await tabs.nth(i).click();
          await page.waitForLoadState("networkidle");
        }
        const wide = await tooWide(page);
        if (wide) found.push(`${where}: ${wide}`);
      }
    }
    expect(found).toEqual([]);
  });
}
