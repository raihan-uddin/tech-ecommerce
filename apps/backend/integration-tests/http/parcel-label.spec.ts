import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { MAX_LABEL_ORDERS } from "../../src/api/admin/parcel-labels/route";
import { formatPrice } from "../../src/lib/email/format";
import { sellerOf, type BusinessSetting } from "../../src/lib/invoice/data";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA } from "../../src/lib/seed-store";
import { seedSettings } from "../../src/lib/settings/seed-settings";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { placeOrder } from "../helpers/checkout";
import { loadAllClients } from "../helpers/clients";
import { pdfText } from "../helpers/pdf-text";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

const [client] = loadAllClients();

// Parcel labels (issue 495). Test data only: the checkout helper's made-up shopper
// ("Test Shopper", 01700000000, Road 1, Dhaka).
medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("parcel label PDF (issue 495)", () => {
      const get = (path: string, headers: object) =>
        api.get(path, { headers, responseType: "arraybuffer", validateStatus: () => true });
      const labels = (ids: string[], more = "") =>
        `/admin/parcel-labels?order_ids=${ids.join(",")}${more}`;
      const isPdf = (res: { status: number; headers: Record<string, string>; data: Buffer }) =>
        res.status === 200 &&
        String(res.headers["content-type"]).startsWith("application/pdf") &&
        Buffer.from(res.data).subarray(0, 5).toString() === "%PDF-";
      const pages = (pdf: Buffer) =>
        [
          ...Buffer.from(pdf)
            .toString("latin1")
            .matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g),
        ]
          // The page tree may repeat the box: count page objects, read the size from any box.
          .map((m) => [Math.round(Number(m[1])), Math.round(Number(m[2]))]);
      const pageObjects = (pdf: Buffer) =>
        Buffer.from(pdf)
          .toString("latin1")
          .match(/\/Type \/Page\b/g)!.length;
      const message = (res: { data: Buffer }) =>
        JSON.parse(Buffer.from(res.data).toString()).message as string;
      const prints = () =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "parcel_label.print" });

      beforeEach(async () => {
        resetRateLimits();
        const container = getContainer();
        await seedRoles(container);
        await seedSettings(container, client);
      });

      /** A Cash on Delivery order; `pack` marks it packed (one parcel at the default location). */
      async function order(pack = true) {
        const container = getContainer();
        const placed = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const query = container.resolve(ContainerRegistrationKeys.QUERY);
        const read = async () => {
          const { data } = await query.graph({
            entity: "order",
            fields: ["total", "items.id", "items.quantity", "fulfillments.id"],
            filters: { id: placed.order.id },
          });
          return data[0] as unknown as {
            total: number;
            items: { id: string; quantity: number }[];
            fulfillments: { id: string }[];
          };
        };
        const lines = (await read()).items.map((i) => ({ id: i.id, quantity: Number(i.quantity) }));
        const manager = await staffUser(container, "order_manager");
        if (pack) {
          const packed = await api.post(
            `/admin/orders/${placed.order.id}/fulfillments`,
            { items: lines },
            { headers: manager.headers },
          );
          expect(packed.status).toBe(200);
        }
        const now = await read();
        return {
          ...placed.order,
          total: Number(now.total),
          lines,
          fulfillmentId: now.fulfillments[0]?.id,
          location: placed.seeded.locationIds[0]!,
          manager,
        };
      }

      it("prints a 100 × 150 mm label with the shop, recipient, order, COD, courier and tracking number; the print is audited without personal data", async () => {
        const container = getContainer();
        const o = await order();
        const business = (await container
          .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
          .getSetting("business")) as BusinessSetting;
        const seller = sellerOf(business, "en");
        expect(seller.name).toBeTruthy();
        expect(seller.hotline).toBeTruthy();

        const res = await get(labels([o.id]), o.manager.headers);
        expect(isPdf(res)).toBe(true);
        expect(res.headers["cache-control"]).toContain("no-store");
        expect(pageObjects(res.data)).toBe(1);
        expect(pages(res.data)[0]).toEqual([283, 425]); // 100 × 150 mm in points
        const text = pdfText(res.data);
        for (const shown of [
          seller.name,
          `Phone: ${seller.hotline}`,
          "Test Shopper",
          "01700000000",
          "Road 1, Dhaka",
          `Order #${o.display_id}`,
          "Parcel 1 of 1",
          "Cash to collect (COD)",
          formatPrice(o.total).replace(/[^\d,.]/g, ""),
        ]) {
          expect(text).toContain(shown);
        }
        expect(o.total).toBeGreaterThan(0);
        expect(text).not.toContain("Tracking number");

        // Shipped by hand: the courier and the tracking number are on the label.
        const shipped = await api.post(
          `/admin/orders/${o.id}/fulfillments/${o.fulfillmentId}/shipments`,
          {
            items: o.lines,
            labels: [{ tracking_number: "PA10001", tracking_url: "", label_url: "" }],
            additional_data: { courier: "pathao" },
          },
          { headers: o.manager.headers },
        );
        expect(shipped.status).toBe(200);
        const after = pdfText((await get(labels([o.id], "&locale=bn"), o.manager.headers)).data);
        for (const shown of ["Pathao", "PA10001", "Test Shopper", `#${o.display_id}`]) {
          expect(after).toContain(shown);
        }

        const entries = await prints();
        expect(entries).toHaveLength(2);
        expect(entries[0]).toMatchObject({
          actor_user_id: o.manager.user.id,
          actor_role: "order_manager",
          entity_type: "order",
          entity_id: o.id,
          after: { order_ids: [o.id], fulfillment_ids: [o.fulfillmentId], size: "100x150" },
        });
        const stored = JSON.stringify(entries);
        for (const hidden of ["01700000000", "Road 1", "Shopper"]) {
          expect(stored).not.toContain(hidden);
        }
      });

      it("cash to collect, against the order's real balance: two parcels, an advance, paid, given back", async () => {
        const container = getContainer();
        const placed = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          quantity: 2,
        });
        const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "order",
          fields: ["total", "items.id", "payment_collections.payments.id"],
          filters: { id: placed.order.id },
        });
        const read = data[0] as unknown as {
          total: number;
          items: { id: string }[];
          payment_collections: { payments: { id: string }[] }[];
        };
        const total = Number(read.total);
        const { headers } = await staffUser(container, "owner");
        const base = `/admin/orders/${placed.order.id}/fulfillments`;
        const items = [{ id: read.items[0]!.id, quantity: 1 }];
        const pack = async () => {
          const res = await api.post(`${base}?fields=*fulfillments`, { items }, { headers });
          const all = res.data.order.fulfillments as { id: string; created_at: string }[];
          return all.sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at))[0]!.id;
        };
        const text = async () => pdfText((await get(labels([placed.order.id]), headers)).data);
        const taka = (n: number) => formatPrice(n).replace(/[^\d,.]/g, "");
        const count = (t: string, part: string) => t.split(part).length - 1;

        await pack();
        expect(await text()).toContain(taka(total));

        // Two parcels: which one collects is not known, so neither label has a number.
        const second = await pack();
        let t = await text();
        expect(count(t, "Check with the office")).toBe(2);
        expect(t).not.toContain(taka(total));
        expect(t).not.toContain("Collect no cash");

        // Parcel 2 cancelled before it left: parcel 1 is the only one again.
        await api.post(`${base}/${second}/cancel`, {}, { headers });
        t = await text();
        expect(t).toContain(taka(total));
        expect(t).not.toContain("Check with the office");

        // An advance is taken off, the rest is collected; then all of it is paid.
        const payment = `/admin/payments/${read.payment_collections[0]!.payments[0]!.id}`;
        await api.post(`${payment}/capture`, { amount: 1000 }, { headers });
        t = await text();
        expect(t).toContain(taka(total - 1000));
        expect(t).not.toContain(taka(total));
        await api.post(`${payment}/capture`, { amount: total - 1000 }, { headers });
        expect(await text()).toContain("Collect no cash");

        // A part given back is written off by Medusa: still nothing to collect. When everything
        // was given back and the parcel still goes out, what is owed is not certain.
        await api.post(`${payment}/refund`, { amount: 500 }, { headers });
        expect(await text()).toContain("Collect no cash");
        await api.post(`${payment}/refund`, { amount: total - 500 }, { headers });
        t = await text();
        expect(t).toContain("Check with the office");
        expect(t).not.toContain("Collect no cash");
      });

      it("prints selected orders together: A4 with four labels a sheet, one label a page at 100 × 150 mm", async () => {
        const first = await order();
        const second = await order();
        const ids = [first.id, second.id];

        const a4 = await get(labels(ids, "&size=a4"), first.manager.headers);
        expect(isPdf(a4)).toBe(true);
        expect(pageObjects(a4.data)).toBe(1);
        expect(pages(a4.data)[0]).toEqual([595, 842]);
        const text = pdfText(a4.data);
        expect(text.indexOf(`Order #${first.display_id}`)).toBeGreaterThan(-1);
        expect(text.indexOf(`Order #${second.display_id}`)).toBeGreaterThan(
          text.indexOf(`Order #${first.display_id}`),
        );

        const thermal = await get(labels(ids), first.manager.headers);
        expect(pageObjects(thermal.data)).toBe(2);
        expect(await prints()).toHaveLength(2);
        expect((await prints()).at(-1)).toMatchObject({ entity_id: null });
      });

      it("refuses other roles, bad input, too many orders and orders that are not packed; nothing is printed or audited", async () => {
        const container = getContainer();
        const packed = await order();
        const unpacked = await order(false);
        const writer = await staffUser(container, "writer");
        const h = packed.manager.headers;

        expect((await get(labels([packed.id]), writer.headers)).status).toBe(403);
        expect((await get(labels([packed.id]), {})).status).toBe(401);
        expect((await get("/admin/parcel-labels", h)).status).toBe(400);
        expect((await get(labels([packed.id], "&size=a5"), h)).status).toBe(400);
        expect((await get(labels(["order_missing"]), h)).status).toBe(404);
        const tooMany = Array.from({ length: MAX_LABEL_ORDERS + 1 }, (_, i) => `order_${i}`);
        const capped = await get(labels(tooMany), h);
        expect(capped.status).toBe(400);
        expect(message(capped)).toContain(`1 to ${MAX_LABEL_ORDERS}`);
        const notPacked = await get(labels([packed.id, unpacked.id]), h);
        expect(notPacked.status).toBe(400);
        expect(message(notPacked)).toContain(String(unpacked.display_id));
        expect(message(notPacked)).not.toContain("Shopper");

        expect(await prints()).toHaveLength(0);
      });

      it("staff limited to a location print the parcels packed at their own location only", async () => {
        const container = getContainer();
        const o = await order();
        const elsewhere = (
          await container
            .resolve(Modules.STOCK_LOCATION)
            .createStockLocations({ name: "Second warehouse" })
        ).id;
        const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
        const here = await staffUser(container, "warehouse_stock");
        await rbac.setUserRole(here.user.id, "warehouse_stock", o.location);
        const there = await staffUser(container, "warehouse_stock");
        await rbac.setUserRole(there.user.id, "warehouse_stock", elsewhere);

        expect(isPdf(await get(labels([o.id]), here.headers))).toBe(true);
        const refused = await get(labels([o.id]), there.headers);
        expect(refused.status).toBe(403);
        expect(message(refused)).toContain("own location");
        expect(Buffer.from(refused.data).toString()).not.toContain("Shopper");
        // Unscoped staff are not limited.
        expect(isPdf(await get(labels([o.id]), o.manager.headers))).toBe(true);
        expect((await prints()).map((e) => e.actor_user_id)).toEqual([
          here.user.id,
          o.manager.user.id,
        ]);
      });
    });
  },
});
