import { expect, type Locator, test } from "@playwright/test";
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

/** These buttons are on the screen, whole. */
async function whole(box: Locator, names: string[]) {
  for (const name of names) {
    const button = box.getByRole("button", { name });
    await button.scrollIntoViewIfNeeded();
    const at = (await button.boundingBox())!;
    expect(at.x).toBeGreaterThanOrEqual(0);
    expect(at.x + at.width).toBeLessThanOrEqual(360);
    expect(await button.evaluate((b) => b.scrollWidth <= b.clientWidth)).toBe(true);
  }
}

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
        parcel: "Order #1978: is the cancelled parcel really cancelled at the courier?",
        checked: "Cancelled there, no cash taken: count it",
        back: "Go back",
      },
      bn: {
        open: "এই অর্ডারের পেমেন্ট হিসেবে ধরুন",
        title: "অর্ডার #1978: ডেলিভারির সময় কি ক্যাশ নেওয়া হয়েছে?",
        yes: "ক্যাশ নেওয়া হয়নি: পেমেন্ট ধরুন",
        no: "নেওয়া হয়েছে, বা নিশ্চিত নই",
        parcel: "অর্ডার #1978: বাতিল করা পার্সেলটি কি কুরিয়ারের কাছেও বাতিল হয়েছে?",
        checked: "সেখানে বাতিল, ক্যাশ নেওয়া হয়নি: পেমেন্ট ধরুন",
        back: "ফিরে যান",
      },
    }[lang];
    const saved: unknown[] = [];
    await page.route("**/admin/unsettled-payments", (route) =>
      route.fulfill({ json: { payments: [PAYMENT], unclear_refunds: [], notes: [] } }),
    );
    await page.route("**/admin/unsettled-payments/pay_e2e/**", (route) => {
      expect(new URL(route.request().url()).pathname).toMatch(/\/pay_e2e\/count-by-owner$/);
      const says = route.request().postDataJSON();
      saved.push(says);
      return route.fulfill({
        json: says.parcel_cancelled ? { ok: true } : { ok: false, warning: "parcel_unclear" },
      });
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
    await whole(box, [words.yes, words.no]);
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
    // A cancelled parcel may still be at the courier: asked before anything is saved.
    const parcel = page.getByRole("alertdialog", { name: words.parcel });
    await expect(parcel).toBeVisible();
    await whole(parcel, [words.checked, words.back]);
    await page.screenshot({ path: test.info().outputPath(`cancelled-parcel-${lang}.png`) });
    await parcel.getByRole("button", { name: words.back }).click();
    await expect(parcel).toBeHidden();
    expect(saved).toEqual([{ no_cash_collected: true }]);

    await ask();
    await box.getByRole("button", { name: words.yes }).click();
    await parcel.getByRole("button", { name: words.checked }).click();
    await expect
      .poll(() => saved.at(-1))
      .toEqual({ no_cash_collected: true, parcel_cancelled: true });
  });
}
