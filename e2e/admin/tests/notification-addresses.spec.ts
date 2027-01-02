import { expect, test } from "@playwright/test";
import { ok, staffApi } from "../api.ts";
import { staffState } from "../staff.ts";

// Settings → Notifications: a web address of another website is refused, and one saved before that
// rule is named. The list is played here: nothing of the kind can be saved any more.

test.use({ storageState: staffState("owner") });

test("another website's address: refused in বাংলা, and a saved one is named", async ({ page }) => {
  const { user } = await ok<{ user: { id: string } }>(
    await (await staffApi("owner")).get("/admin/users/me"),
  );
  await page.addInitScript(
    (id) => localStorage.setItem(`technova.admin.lang.${id}`, "bn"),
    user.id,
  );
  await page.route("**/admin/settings/notifications", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const answer = await route.fetch();
    await route.fulfill({
      json: {
        ...(await answer.json()),
        other_addresses: [
          { event: "order_shipped", channel: "email", address: "https://other.example/pay" },
        ],
      },
    });
  });
  await page.goto("/app/settings/notifications", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("listitem").filter({ hasText: "other.example" })).toHaveText(
    "অর্ডার পাঠানো হয়েছে (ইমেইল): https://other.example/pay",
  );
  await page.locator("#order_placed-email-body-en").fill("Pay at other.example/pay");
  await page.getByRole("button", { name: "সেভ করুন" }).click();
  await expect(page.getByText(/^কিছু সেভ হয়নি: “other\.example\/pay” শপের নিজের/)).toBeVisible();
});

// Settings → Store is Medusa's own form, which shows a refusal in English only: our notice says it.
test("the shop's name with another website's address: refused in বাংলা on Settings → Store", async ({
  page,
}) => {
  const { user } = await ok<{ user: { id: string } }>(
    await (await staffApi("owner")).get("/admin/users/me"),
  );
  await page.addInitScript(
    (id) => localStorage.setItem(`technova.admin.lang.${id}`, "bn"),
    user.id,
  );
  await page.goto("/app/settings/store/edit", { waitUntil: "domcontentloaded" });
  const name = page.locator('input[name="name"]');
  await expect(name).not.toHaveValue("");
  await name.fill("Shop other.example/pay");
  await page.getByRole("dialog").locator('button[type="submit"]').click();
  await expect(
    page.getByText(/^কিছু সেভ হয়নি: “other\.example\/pay” শপের .*শপের নাম ও শোরুমের ঠিকানা/),
  ).toBeVisible();
});
