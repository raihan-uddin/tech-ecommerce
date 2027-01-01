import { expect, test, type Page } from "@playwright/test";
import { createProduct, ok, placeOrder, staffApi, storeApi } from "../../api.ts";
import { staffState } from "../../staff.ts";

// "Cash received" on the order page when the order's total changed after the parcel left (issue
// 1845). Up: first what was to be collected then; the rest comes with the next parcel (#2100). Down: staff say what the customer paid.

test.use({ storageState: staffState("owner") });
// Each test places, packs and edits its own order first.
test.setTimeout(60_000);

/** An order of `quantity` left the shop and was delivered. More: edited on its way. Less: returned. */
async function changedOnItsWay(quantity: number, to: number) {
  const owner = await staffApi("owner");
  const product = await createProduct(owner, {
    sku: `E2E-CASH-${Date.now()}`,
    manageInventory: false,
  });
  const { id } = await placeOrder(owner, await storeApi(owner), product.variants[0]!.id);
  const setQuantity = async (item: string, n: number) => {
    await post("/admin/order-edits", { order_id: id });
    await post(`/admin/order-edits/${id}/items/item/${item}`, { quantity: n });
    await post(`/admin/order-edits/${id}/confirm`);
  };
  const path = `/admin/orders/${id}`;
  const post = async <T = unknown>(to: string, data: object = {}) =>
    ok<T>(await owner.post(to, { data }));
  const read = async () =>
    (
      await ok<{
        order: { total: number; items: { id: string }[]; fulfillments: { id: string }[] };
      }>(await owner.get(`${path}?fields=total,items.id,fulfillments.id`))
    ).order;
  const item = (await read()).items[0]!.id;
  if (quantity > 1) await setQuantity(item, quantity);
  const before = (await read()).total;
  const items = [{ id: item, quantity }];
  await post(`${path}/fulfillments`, { items });
  const parcel = `${path}/fulfillments/${(await read()).fulfillments[0]!.id}`;
  await post(`${parcel}/shipments`, {
    items,
    labels: [{ tracking_number: "E2ECASH1", tracking_url: "", label_url: "" }],
    additional_data: { courier: "Pathao" },
  });
  if (to > quantity) await setQuantity(item, to);
  await post(`${parcel}/mark-as-delivered`);
  if (to < quantity) {
    const { return: back } = await post<{ return: { id: string } }>("/admin/returns", {
      order_id: id,
    });
    const goods = { items: [{ id: item, quantity: quantity - to }] };
    const path = `/admin/returns/${back.id}`;
    await post(`${path}/request-items`, goods);
    await post(`${path}/request`);
    await post(`${path}/receive`);
    await post(`${path}/receive-items`, goods);
    await post(`${path}/receive/confirm`);
  }
  const status = async () =>
    (
      await ok<{ order: { payment_status: string } }>(
        await owner.get(`${path}?fields=payment_status`),
      )
    ).order.payment_status;
  /** The piece that was added later leaves in a parcel of its own. */
  const sendRest = async () => {
    const one = { items: [{ id: item, quantity: 1 }] };
    const known = (await read()).fulfillments.map((f) => f.id);
    await post(`${path}/fulfillments`, one);
    const second = (await read()).fulfillments.find((f) => !known.includes(f.id))!;
    await post(`${path}/fulfillments/${second.id}/shipments`, {
      ...one,
      labels: [{ tracking_number: "E2ECASH2", tracking_url: "", label_url: "" }],
      additional_data: { courier: "Pathao" },
    });
  };
  return { id, before, after: (await read()).total, status, sendRest };
}
const taka = (n: number) => n.toLocaleString("en-IN");

test("total up: records what was to be collected, and the rest only as an advance before the next parcel", async ({
  page,
}) => {
  const { id, before, after, status } = await changedOnItsWay(1, 2);
  const amount = (n: number) => new RegExp(`Cash received \\(.*${taka(n)}\\)`);
  await page.goto(`/app/orders/${id}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByText("The total went up later.")).toBeVisible();
  await page.getByRole("button", { name: amount(before) }).click();
  await expect(page.getByText("is recorded separately")).toBeVisible();
  await page.getByRole("button", { name: "Cash received", exact: true }).click();
  // The added piece is not sent yet: its money is not here, unless the customer paid it before.
  const later = page.getByTestId("cash-ahead");
  await expect(later).toContainText(taka(after - before));
  await expect(later).toContainText("a parcel that has not been sent yet");
  await expect(page.getByRole("button", { name: /^Cash received/ })).toHaveCount(0);
  await page.getByLabel("Advance received (৳)").fill(String(after - before));
  const advance = page.getByRole("button", { name: "Record an advance", exact: true });
  await advance.click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Record an advance" }).click();
  await expect(page.getByText("Cash on Delivery money")).toHaveCount(0);
  expect(await status()).toBe("captured");
});

test("a parcel is coming back and nothing is owed: the page says what to press", async ({
  page: owner,
  browser,
}) => {
  const { id, sendRest } = await changedOnItsWay(1, 2);
  await sendRest();
  // Only a courier says "returning": the server's answer for it is played in the browser.
  const open = async (page: Page) => {
    await page.route("**/cash-collected", (route) =>
      route.fulfill({
        json: {
          cash: {
            open: 5000,
            owed: 0,
            record: { kind: "ahead", amount: 0 },
            waiting: false,
            on_its_way: false,
            give_up: null,
          },
        },
      }),
    );
    await page.goto(`/app/orders/${id}`, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("cash-ahead")).toContainText("Nothing is to be collected.");
    await expect(page.getByRole("button", { name: /^Cash received/ })).toHaveCount(0);
  };
  const noButton = "Don't have the button? Ask the Manager.";
  await open(owner);
  await expect(
    owner.getByRole("button", { name: /^The parcel came back or is lost/ }).first(),
  ).toBeVisible();
  await expect(owner.getByTestId("cash-ahead")).not.toContainText(noButton);
  // Accounts sees the order, but not that button.
  const accounts = await browser.newContext({ storageState: staffState("accounts") });
  const page = await accounts.newPage();
  await open(page);
  await expect(page.getByTestId("cash-ahead")).toContainText(noButton);
  await accounts.close();
});

test("total down: staff say that the customer paid only the new amount", async ({ page }) => {
  const { id, before, after, status } = await changedOnItsWay(2, 1);
  await page.goto(`/app/orders/${id}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByText("What did the customer pay?")).toBeVisible();
  await expect(page.getByText("If it was another amount, record nothing")).toBeVisible();
  const full = page.getByRole("button", { name: new RegExp(`^Paid .*${taka(before)}: the Owner`) });
  const lower = page.getByRole("button", {
    name: new RegExp(`^Paid only .*${taka(after)}: no refund$`),
  });
  await expect(full).toBeEnabled();
  await full.click();
  await expect(page.getByText("this does not happen by itself")).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await lower.click();
  await expect(page.getByText("otherwise nobody refunds")).toBeVisible();
  await page.getByRole("button", { name: "Cash received", exact: true }).click();
  await expect(page.getByText("Cash on Delivery money")).toHaveCount(0);
  expect(await status()).toBe("captured");
});

test("total down, on a phone in Bangla: both choices fit and look the same", async ({ page }) => {
  const owner = await staffApi("owner");
  const { user } = await ok<{ user: { id: string } }>(await owner.get("/admin/users/me"));
  await page.addInitScript(
    ([key, value]) => localStorage.setItem(key!, value!),
    [`technova.admin.lang.${user.id}`, "bn"],
  );
  await page.setViewportSize({ width: 390, height: 844 });
  const { id } = await changedOnItsWay(2, 1);
  await page.goto(`/app/orders/${id}`, { waitUntil: "domcontentloaded" });
  // No hover shade (issue 2354): the pointer rests away from both buttons.
  await page.mouse.move(0, 0);
  const looks: string[] = [];
  for (const name of [/রিফান্ড করবেন$/, /রিফান্ড নেই$/]) {
    const button = page.getByRole("button", { name });
    await expect(button).toBeEnabled();
    const box = (await button.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    // The first button is enabled once the order's state has loaded, and its colour then fades
    // from the disabled shade (issue 2354): read it once every transition on it has ended.
    const { fits, look } = await button.evaluate(async (el) => {
      let fades = el.getAnimations();
      while (fades.length) {
        await Promise.allSettled(fades.map((a) => a.finished));
        fades = el.getAnimations();
      }
      return {
        fits: el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
        look: getComputedStyle(el).backgroundColor,
      };
    });
    expect(fits).toBe(true);
    looks.push(look);
  }
  expect(looks[0]).toBe(looks[1]);
});

test("nothing to pay any more: paid nothing, and the cash page still lists the order", async ({
  page,
}) => {
  const { id, before, after } = await changedOnItsWay(2, 1);
  const owner = await staffApi("owner");
  const credit = { amount: after, reference: "goodwill", reference_id: "test" };
  await ok(await owner.post(`/admin/orders/${id}/credit-lines`, { data: credit }));
  await page.goto(`/app/orders/${id}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByText("Did the customer pay anything?")).toBeVisible();
  await page.getByRole("button", { name: "Paid nothing: no refund" }).click();
  await expect(page.getByText("Paid nothing?", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByText("Saved: the customer paid nothing").first()).toBeVisible();
  await page.goto("/app/cash-on-delivery", { waitUntil: "domcontentloaded" });
  const row = page.getByRole("row").filter({ has: page.locator(`a[href$="/orders/${id}"]`) });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("E2ECASH1");
  await expect(row).toContainText(taka(before));
  await expect(page.getByText("Customer paid less than was to be collected")).toBeVisible();
  // Part of it comes in later (issue 1965): never more than is missing.
  await row.getByRole("button", { name: /^Record later money/ }).click();
  const form = page.getByRole("dialog");
  const save = form.getByRole("button", { name: "Record later money" });
  await form.getByLabel("Money received (৳)").fill(String(before + 1));
  await expect(form.getByRole("alert")).toContainText("ask the Owner");
  await expect(save).toBeDisabled();
  await form.getByLabel("Money received (৳)").fill("100");
  await save.click();
  await expect(page.getByText("Recorded: ৳100").first()).toBeVisible();
  await expect(row).toContainText("৳100");
});

test("all of it came back and nothing was paid: the Owner gives up the delivery charge", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { id, before, after } = await changedOnItsWay(1, 0);
  await page.goto(`/app/orders/${id}`, { waitUntil: "domcontentloaded" });
  const give = page.getByRole("button", { name: new RegExp(`^Paid nothing, give up .*${after}$`) });
  await expect(give).toBeDisabled(); // no note yet
  await page.locator("#give-up-note").fill("Refused at the door");
  await give.click();
  await expect(page.getByText("The order's total goes down by")).toBeVisible();
  await page.getByRole("button", { name: new RegExp(`^Give up .*${after}$`) }).click();
  await expect(page.getByText("Cash on Delivery money")).toHaveCount(0);
  await page.goto("/app/cash-on-delivery", { waitUntil: "domcontentloaded" });
  const row = page.getByRole("row").filter({ has: page.locator(`a[href$="/orders/${id}"]`) });
  await expect(row).toContainText(taka(before));
  await expect(row).toContainText("Refused at the door");
});
