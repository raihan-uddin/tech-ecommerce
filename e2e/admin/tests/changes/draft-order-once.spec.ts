import { expect, test, type Page } from "@playwright/test";
import { createProduct, ok, staffApi } from "../../api.ts";
import { loaded, staffState } from "../../staff.ts";

// Medusa's draft order pages (issue 2087, patches/@medusajs__draft-order): saving or closing one
// leaves no second, empty edit behind, so the order can be packed after converting.

test.use({ storageState: staffState("owner") });

test("products, delivery and coupons of a draft: saving or closing leaves no open edit", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const owner = await staffApi("owner");
  const product = await createProduct(owner, {
    sku: `E2E-DRAFT-${Date.now()}`,
    manageInventory: false,
  });
  const one = async <T>(path: string, key: string) =>
    (await ok<Record<string, T[]>>(await owner.get(path)))[key]![0]!;
  const region = await one<{ id: string }>("/admin/regions?limit=1", "regions");
  const channel = await one<{ id: string }>("/admin/sales-channels?limit=1", "sales_channels");
  const { draft_order: draft } = await ok<{ draft_order: { id: string } }>(
    await owner.post("/admin/draft-orders", {
      data: {
        region_id: region.id,
        sales_channel_id: channel.id,
        email: `draft${Date.now()}@example.test`,
      },
    }),
  );
  const openChange = async () =>
    (
      await ok<{ order: { order_change: unknown } }>(
        await owner.get(`/admin/orders/${draft.id}/preview`),
      )
    ).order.order_change ?? null;

  const sent: string[] = [];
  page.on("request", (r) => {
    const path = new URL(r.url()).pathname;
    if (r.method() !== "GET" && /^\/admin\/(draft-orders|order-edits)\//.test(path)) {
      sent.push(`${r.method()} ${path.split(draft.id)[1]}`);
    }
  });
  const open = async (tab: string) => {
    sent.length = 0;
    await page.goto(`/app/draft-orders/${draft.id}/${tab}`, { waitUntil: "domcontentloaded" });
    await expect.poll(() => sent).toEqual(["POST /edit"]);
    await loaded(page, `the ${tab} page`);
  };
  const closed = async (p: Page, how: string) => {
    await p.waitForURL(`**/app/draft-orders/${draft.id}`);
    await loaded(p, how);
  };

  for (const tab of ["items", "shipping", "promotions"]) {
    await open(tab);
    if (tab === "items") {
      await ok(
        await owner.post(`/admin/draft-orders/${draft.id}/edit/items`, {
          data: { items: [{ variant_id: product.variants[0]!.id, quantity: 1 }] },
        }),
      );
    }
    await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).dblclick();
    await closed(page, `after saving ${tab}`);
    expect(sent.filter((s) => s === "POST /edit")).toHaveLength(1);
    expect(sent.filter((s) => s === "POST /edit/confirm")).toHaveLength(1);
    expect(await openChange()).toBeNull();

    await open(tab);
    await page.keyboard.press("Escape");
    await closed(page, `after closing ${tab}`);
    expect(sent).toEqual(["POST /edit", "DELETE /edit"]);
    expect(await openChange()).toBeNull();
  }
});
