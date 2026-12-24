import { expect, test, type Page } from "@playwright/test";
import { extensionScreens, loaded, openScreen, staffState } from "../staff.ts";

// On a phone (390 px) no admin extension screen scrolls sideways, on any of its tabs, in English
// and Bangla. A wide table scrolls inside its own box (components/scroll-table.tsx). No switch is
// squeezed by the text beside it (issue 2026).

test.use({ storageState: staffState("owner"), viewport: { width: 390, height: 844 } });

/** What makes the page scroll sideways: "" when nothing does, else the elements to look at. */
const tooWide = (page: Page) =>
  page.evaluate(() => {
    const main = document.querySelector("main")!;
    // <main> and everything around it: an element can also stretch the frame of the page only.
    const frames: Element[] = [];
    for (let el: Element | null = main; el; el = el.parentElement) frames.push(el);
    const frame = frames.find((el) => el.scrollWidth > el.clientWidth + 1);
    if (!frame) return "";
    const edge = main.getBoundingClientRect().left + main.clientWidth + 1;
    // Inside a box that scrolls by itself; one that is not positioned does not hold an absolute
    // element.
    const boxed = (el: Element) => {
      const absolute = getComputedStyle(el).position === "absolute";
      for (let p = el.parentElement; p && p !== main; p = p.parentElement) {
        const { overflowX, position } = getComputedStyle(p);
        if (overflowX !== "visible" && (!absolute || position !== "static")) return true;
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
    const which = frame.tagName.toLowerCase();
    return `<${which}> ${frame.scrollWidth} px: ${names.join(", ") || "no element found"}`;
  });

/** The names of the switches narrower than Medusa's smallest one (28 px): the knob sticks out. */
const squeezed = (page: Page) =>
  page
    .locator("main [role=switch]:visible")
    .evaluateAll((all) =>
      all
        .filter((el) => el.getBoundingClientRect().width < 28)
        .map((el) => (el as HTMLButtonElement).labels?.[0]?.textContent ?? el.id),
    );

for (const lang of ["en", "bn"]) {
  test(`every admin extension screen fits a phone (${lang})`, async ({ page }) => {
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
      // squeezed() also finds nothing when there is no switch, so one must be there on this screen.
      if (screen === "/settings/theme")
        await expect(page.locator("main [role=switch]").first()).toBeVisible();
      const tabs = page.locator("main").getByRole("tab");
      const count = await tabs.count();
      for (let i = 0; i < Math.max(count, 1); i++) {
        let where = screen;
        if (count) {
          where += ` › ${await tabs.nth(i).innerText()}`;
          await tabs.nth(i).click();
          await loaded(page, where);
        }
        const wide = await tooWide(page);
        if (wide) found.push(`${where}: ${wide}`);
        for (const name of await squeezed(page)) found.push(`${where}: squeezed switch "${name}"`);
      }
    }
    expect(found).toEqual([]);
  });
}
