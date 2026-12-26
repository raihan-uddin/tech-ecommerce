import { expect, test } from "@playwright/test";
import { createProduct, ok, placeOrder, staffApi, storeApi } from "../../api.ts";
import { staffState } from "../../staff.ts";

// Customer summary (issue 334): the card on a customer's page shows the server's figures, says
// so when there are no orders yet, and shows an error instead of numbers when the request fails.

type Summary = { orders: { count: number; total_spent: number } };

test.use({ storageState: staffState("owner") });

test("a customer's page shows their order figures; empty and error states", async ({ page }) => {
  const owner = await staffApi("owner");
  const product = await createProduct(owner, {
    sku: `E2E-CSUM-${Date.now()}`,
    manageInventory: false,
  });
  // Their own customer: other tests place orders for the usual shopper at the same time.
  const placed = await placeOrder(
    owner,
    await storeApi(owner),
    product.variants[0]!.id,
    `csum-buyer-${Date.now()}@e2e.invalid`,
  );
  const { order } = await ok<{ order: { customer_id: string } }>(
    await owner.get(`/admin/orders/${placed.id}?fields=customer_id`),
  );
  const path = `/admin/customers/${order.customer_id}/summary`;
  const { summary } = await ok<{ summary: Summary }>(await owner.get(path));
  expect(summary.orders.count).toBeGreaterThan(0);

  const card = page.getByTestId("customer-summary");
  const figure = (label: string) =>
    card
      .locator("dl > div")
      .filter({ has: page.locator("dt").getByText(label, { exact: true }) })
      .locator("dd");

  await page.goto(`/app/customers/${order.customer_id}`, { waitUntil: "domcontentloaded" });
  await expect(card.getByRole("heading", { name: "Customer summary" })).toBeVisible();
  await expect(figure("Orders")).toHaveText(String(summary.orders.count));
  await expect(figure("Total spent")).toHaveText(
    `৳${new Intl.NumberFormat("en-IN").format(summary.orders.total_spent)}`,
  );
  await expect(card.getByText("No orders yet")).toHaveCount(0);

  // বাংলা on request.
  await card.getByRole("button", { name: "বাংলা" }).click();
  await expect(card.getByRole("heading", { name: "গ্রাহকের সারসংক্ষেপ" })).toBeVisible();
  await card.getByRole("button", { name: "EN" }).click();

  // A customer who has not ordered: no money figures, a plain sentence instead.
  const { customer } = await ok<{ customer: { id: string } }>(
    await owner.post("/admin/customers", {
      data: { email: `csum-${Date.now()}@e2e.invalid`, first_name: "New" },
    }),
  );
  await page.goto(`/app/customers/${customer.id}`, { waitUntil: "domcontentloaded" });
  await expect(
    card.getByText("No orders yet. Figures appear after the first order."),
  ).toBeVisible();
  await expect(card.locator("dt", { hasText: "Total spent" })).toHaveCount(0);
  await expect(figure("Reviews")).toHaveText("0");

  // The request fails: an error, no numbers.
  await page.route(`**/admin/customers/${customer.id}/summary`, (route) =>
    route.fulfill({ status: 500, json: { message: "Something went wrong. Try again." } }),
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(card.getByRole("alert")).toHaveText("Something went wrong. Try again.", {
    timeout: 30_000, // the admin retries a failed request before it gives up
  });
  await expect(card.locator("dt")).toHaveCount(0);

  // A role without customers.view is refused by the server.
  expect((await (await staffApi("writer")).get(path)).status()).toBe(403);
});
