import { expect, test } from "@playwright/test";
import { createProduct, ok, placeOrder, staffApi, storeApi } from "../../api.ts";
import { openScreen, staffState } from "../../staff.ts";

// Invoice print (issue 853): a real order, printed from the order queue as the Owner. The
// print link returns a PDF; the single-order PDF route refuses a role without orders.view.

test.use({ storageState: staffState("owner") });

test("prints an order's invoice from the order queue; a role without orders.view is refused", async ({
  page,
}) => {
  const owner = await staffApi("owner");
  const product = await createProduct(owner, {
    sku: `E2E-INV-${Date.now()}`,
    manageInventory: false,
  });
  const order = await placeOrder(owner, await storeApi(owner), product.variants[0]!.id);

  await page.goto("/app/settings/profile", { waitUntil: "domcontentloaded" });
  await openScreen(page, "/order-queue");
  await page.getByRole("checkbox", { name: `Select order ${order.display_id}` }).check();
  const print = page.getByRole("link", { name: "Print invoices" });
  await expect(print).toHaveAttribute("href", new RegExp(`order_ids=${order.id}`));

  const isPdf = async (path: string, role: string) => {
    const res = await (await staffApi(role)).get(path);
    const body = await res.body();
    return {
      status: res.status(),
      pdf:
        res.headers()["content-type"]?.startsWith("application/pdf") &&
        body.subarray(0, 5).toString() === "%PDF-",
    };
  };
  expect(await isPdf((await print.getAttribute("href"))!, "owner")).toEqual({
    status: 200,
    pdf: true,
  });

  const one = `/admin/orders/${order.id}/invoice.pdf`;
  expect(await isPdf(one, "order_manager")).toEqual({ status: 200, pdf: true });
  expect((await isPdf(one, "writer")).status).toBe(403);
  await ok(await owner.get(`/admin/orders/${order.id}`));
});
