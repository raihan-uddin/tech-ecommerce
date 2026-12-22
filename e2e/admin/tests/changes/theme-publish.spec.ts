import { expect, test } from "@playwright/test";
import { ok, staffApi, storeApi } from "../../api.ts";
import { openScreen, staffState } from "../../staff.ts";

// Theme publish (issue 853), as the Owner on Theme & Layout: switching a feature saves a draft
// the shop does not see; publishing makes it what the storefront reads. A role without
// theme.publish is refused. The previous live theme is put back afterwards.

test.use({ storageState: staffState("owner") });

type Theme = { flags: Record<string, boolean> } & Record<string, unknown>;

test("a draft stays off the shop; publishing makes it live; others cannot publish", async ({
  page,
}) => {
  const owner = await staffApi("owner");
  const store = await storeApi(owner);
  const live = async () =>
    (
      await ok<{ storefront: { theme: Theme | null } }>(
        await store.get("/store/settings/storefront"),
      )
    ).storefront.theme;
  const before = await live();

  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/settings/theme");
  // A feature switch other than the Bangla site (that one asks first).
  const flagSwitch = page
    .locator('main button[role="switch"][id^="flag-"]:not([id="flag-bangla_site"])')
    .first();
  const flag = (await flagSwitch.getAttribute("id"))!.slice("flag-".length);
  const was = (await flagSwitch.getAttribute("aria-checked")) === "true";
  await flagSwitch.click();
  await expect(flagSwitch).toHaveAttribute("aria-checked", String(!was));

  try {
    // Draft: saved, not live.
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect
      .poll(async () => {
        const { draft } = await ok<{ draft: { value: Theme } | null }>(
          await owner.get("/admin/theme/draft"),
        );
        return draft?.value.flags[flag];
      })
      .toBe(!was);
    expect((await live())?.flags[flag] ?? was).toBe(was);

    // Publish with a note.
    await page.getByLabel("Version note").fill(`E2E ${flag}`);
    await page.getByRole("button", { name: "Publish", exact: true }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Publish", exact: true })
      .click();
    await expect.poll(async () => (await live())?.flags[flag]).toBe(!was);

    // Content & SEO may edit the theme but not publish it.
    const res = await (
      await staffApi("content_seo")
    ).post("/admin/theme/publish", {
      data: { note: "not allowed", value: await live() },
    });
    expect(res.status()).toBe(403);
  } finally {
    // Put the previous live theme back (the shop's original look when none was published).
    const value =
      before ?? (await ok<{ defaults: Theme }>(await owner.get("/admin/theme/options"))).defaults;
    await ok(await owner.post("/admin/theme/publish", { data: { note: "E2E restore", value } }));
  }
});
