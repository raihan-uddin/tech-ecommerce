import { expect, test } from "@playwright/test";
import { ok, staffApi } from "../../api.ts";
import { openScreen, staffState } from "../../staff.ts";

// An online payment whose order was delivered without cash (issue 1978), as the Owner. The list and
// the saving are answered here: no gateway is on in this shop, and the server has its own tests.

test.use({ storageState: staffState("owner") });

const PAYMENT = {
  id: "pay_e2e",
  gateway: "SSLCOMMERZ",
  reference: "e2e-1978",
  amount: 3260,
  paid_at: new Date().toISOString(),
  customer: "Test Shopper",
  phone: "01700000000",
  order: { id: "order_e2e", display_id: 1978, cancelled: false, delivered: true },
  newer_order: null,
};

for (const lang of ["en", "bn"] as const) {
  test(`only the button that says "no cash" counts it, also on a phone (${lang})`, async ({
    page,
  }) => {
    const words = {
      en: {
        open: "Count it for this order",
        title: "Order #1978: was cash collected at the delivery?",
        yes: "No cash collected: count it",
        no: "Collected, or not sure",
      },
      bn: {
        open: "এই অর্ডারের পেমেন্ট হিসেবে ধরুন",
        title: "অর্ডার #1978: ডেলিভারির সময় কি ক্যাশ নেওয়া হয়েছে?",
        yes: "ক্যাশ নেওয়া হয়নি: পেমেন্ট ধরুন",
        no: "নেওয়া হয়েছে, বা নিশ্চিত নই",
      },
    }[lang];
    const saved: string[] = [];
    await page.route("**/admin/unsettled-payments", (route) =>
      route.fulfill({ json: { payments: [PAYMENT], unclear_refunds: [], notes: [] } }),
    );
    await page.route("**/admin/unsettled-payments/pay_e2e/**", (route) => {
      saved.push(new URL(route.request().url()).pathname);
      return route.fulfill({ json: { ok: true } });
    });
    await page.setViewportSize({ width: 360, height: 740 });
    const owner = await staffApi("owner");
    const { user } = await ok<{ user: { id: string } }>(await owner.get("/admin/users/me"));
    await page.addInitScript(
      ([key, value]) => localStorage.setItem(key!, value!),
      [`technova.admin.lang.${user.id}`, lang],
    );
    await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
    await openScreen(page, "/order-queue");

    const box = page.getByRole("alertdialog", { name: words.title });
    const ask = async () => {
      await page.getByRole("button", { name: words.open }).click();
      await expect(box).toBeVisible();
    };
    await ask();
    // Both buttons are on the screen, whole.
    for (const name of [words.yes, words.no]) {
      const button = box.getByRole("button", { name });
      await button.scrollIntoViewIfNeeded();
      const at = (await button.boundingBox())!;
      expect(at.x).toBeGreaterThanOrEqual(0);
      expect(at.x + at.width).toBeLessThanOrEqual(360);
      expect(await button.evaluate((b) => b.scrollWidth <= b.clientWidth)).toBe(true);
    }
    await page.screenshot({ path: test.info().outputPath(`count-delivered-${lang}.png`) });

    await box.getByRole("button", { name: words.no }).click();
    await expect(box).toBeHidden();
    await ask();
    await page.keyboard.press("Escape");
    await expect(box).toBeHidden();
    await ask();
    await page.mouse.click(2, 2);
    expect(saved).toEqual([]);

    await box.getByRole("button", { name: words.yes }).click();
    await expect.poll(() => saved).toEqual(["/admin/unsettled-payments/pay_e2e/count-delivered"]);
  });
}
