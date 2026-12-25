import { expect, test } from "@playwright/test";
import { ok, staffApi } from "../../api.ts";
import { staffState } from "../../staff.ts";

// A promotion saved in dollars before the admin refused that (issue 2051): its page says that it
// does not work, and what to do. The backend no longer saves one, so its answer is played here.

test.use({ storageState: staffState("owner") });

test("a promotion in another currency says that it does not work in the shop", async ({ page }) => {
  const owner = await staffApi("owner");
  const { promotion } = await ok<{ promotion: { id: string } }>(
    await owner.post("/admin/promotions", {
      data: {
        code: `E2EUSD${Date.now()}`,
        type: "standard",
        status: "draft",
        is_automatic: false,
        application_method: {
          type: "fixed",
          target_type: "order",
          allocation: "across",
          value: 100,
          currency_code: "bdt",
        },
      },
    }),
  );
  try {
    const path = `/app/promotions/${promotion.id}`;
    const heading = page.getByRole("heading", { name: "This promotion does not work in the shop" });
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Minimum order" })).toBeVisible();
    await expect(heading).toBeHidden();

    await page.route(`**/admin/promotions/${promotion.id}*`, async (route) => {
      const res = await route.fetch();
      const body = (await res.json()) as { promotion: { application_method?: object } };
      if (body.promotion.application_method) {
        Object.assign(body.promotion.application_method, { currency_code: "usd" });
      }
      await route.fulfill({ response: res, json: body });
    });
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await expect(heading).toBeVisible();
    await expect(page.getByText("create it again with Bangladeshi Taka")).toBeVisible();
  } finally {
    await ok(await owner.delete(`/admin/promotions/${promotion.id}`));
  }
});
