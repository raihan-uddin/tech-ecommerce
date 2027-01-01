import { expect, test, type Page } from "@playwright/test";
import { ok, staffApi } from "../../api.ts";
import { staffState } from "../../staff.ts";

// The card on an order that was placed without signing in and joined an account (issue 2112): the
// day it joined, "Move back to guest", and why the server refuses. The orders come from the seed.

test.use({ storageState: staffState("owner") });

const TEXT = {
  en: {
    joined: "This order was placed without signing in and was added to this customer's account on",
    button: "Move back to guest",
    ask: "Move this order back to guest?",
    keep: "Keep it",
    done: "Moved back to guest",
    open: "One step on this order is not finished yet: order edit.",
    notJoined: "Not moved: this order is not in a customer's account because of its email",
  },
  bn: {
    joined: "অর্ডারটি লগইন না করে করা হয়েছিল।",
    button: "গেস্টের কাছে ফিরিয়ে দিন",
    ask: "অর্ডারটি গেস্টের কাছে ফিরিয়ে দেবেন?",
    keep: "রেখে দিন",
    done: "গেস্টের কাছে ফেরানো হয়েছে",
    open: "এই অর্ডারের একটি কাজ এখনো শেষ হয়নি: অর্ডার এডিট।",
    notJoined: "ফেরানো হয়নি: ইমেইল ও মোবাইল নম্বর মিলিয়ে",
  },
} as const;

for (const lang of ["en", "bn"] as const) {
  test(`${lang}: an order that joined an account is moved back to the guest, or refused with a reason`, async ({
    page,
    context,
  }) => {
    const s = TEXT[lang];
    const owner = await staffApi("owner");
    const { orders } = await ok<{
      orders: { id: string; customer_id: string; items: { id: string; title: string }[] }[];
    }>(
      await owner.get(
        "/admin/orders?limit=50&order=-created_at&fields=id,customer_id,items.id,items.title",
      ),
    );
    const order = orders.find((o) => o.items.some((i) => i.title === `E2E joined ${lang}`))!;
    expect(order, "the seeded order").toBeTruthy();
    const { user } = await ok<{ user: { id: string } }>(await owner.get("/admin/users/me"));

    const errors: string[] = [];
    const open = async (tab: Page) => {
      tab.on("pageerror", (e) => errors.push(e.message));
      await tab.addInitScript(
        ([key, value]) => localStorage.setItem(key!, value!),
        [`technova.admin.lang.${user.id}`, lang],
      );
      await tab.goto(`/app/orders/${order.id}`, { waitUntil: "domcontentloaded" });
      const card = tab.getByTestId("joined-account");
      await expect(card).toContainText(s.joined);
      return card;
    };
    const card = await open(page);
    // A second tab that is not loaded again: what it shows gets old.
    const stale = await context.newPage();
    const staleCard = await open(stale);

    const press = async (tab: Page, answer: string) => {
      await tab.getByTestId("joined-account").getByRole("button", { name: s.button }).click();
      const dialog = tab.getByRole("alertdialog", { name: s.ask });
      await dialog.getByRole("button", { name: answer, exact: true }).click();
      await expect(dialog).toBeHidden();
    };
    const customerNow = async () =>
      (
        await ok<{ order: { customer_id: string } }>(
          await owner.get(`/admin/orders/${order.id}?fields=customer_id`),
        )
      ).order.customer_id;

    await press(page, s.keep);
    expect(await customerNow()).toBe(order.customer_id);

    // An order edit with a change in it is open: the server names it and moves nothing.
    await ok(await owner.post("/admin/order-edits", { data: { order_id: order.id } }));
    await ok(
      await owner.post(`/admin/order-edits/${order.id}/items/item/${order.items[0]!.id}`, {
        data: { quantity: 2 },
      }),
    );
    const refused = page.waitForResponse((r) => r.request().method() === "DELETE");
    await press(page, s.button);
    expect((await refused).status()).toBe(409);
    await expect(page.getByText(s.open)).toBeVisible();
    expect(await customerNow()).toBe(order.customer_id);
    await ok(await owner.delete(`/admin/order-edits/${order.id}`));

    await press(page, s.button);
    await expect(page.getByText(s.done, { exact: true })).toBeVisible();
    await expect(card).toHaveCount(0);
    expect(await customerNow()).not.toBe(order.customer_id);

    // The old tab still offers it: refused with the reason, and the card goes.
    await press(stale, s.button);
    await expect(stale.getByText(s.notJoined)).toBeVisible();
    await expect(staleCard).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}
