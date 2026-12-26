import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import {
  ContainerRegistrationKeys,
  generateJwtToken,
  Modules,
  ProductStatus,
} from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA, RETURN_REASONS, seedStore } from "../../src/lib/seed-store";
import { seedSettings } from "../../src/lib/settings/seed-settings";
import { replaceSettingValue } from "../../src/lib/shop-setting-value";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { placeOrder } from "../helpers/checkout";
import { loadAllClients } from "../helpers/clients";
import { eraseCustomer, readOpenPoints } from "../helpers/erase";
import { openEdit } from "../helpers/order-edit";
import { staffUser } from "../helpers/staff";

jest.setTimeout(300 * 1000);

// Customer return request (issue 230): GET and POST /store/orders/:id/return-request. A signed-in
// customer asks to return delivered items of their own order while the shop's return window is
// open; the result is a native return left open and unconfirmed, which changes no total and no
// payment, and which staff confirm or cancel and then receive as usual. Test data only.

const [client] = loadAllClients();
const NOTE = "The camera never powered on";
const NOTE_2 = "The second one failed too";

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("customer return request (issue 230)", () => {
      let container: MedusaContainer;
      let pk: string;
      let variantId: string;
      let inventoryItemId: string;
      let location: string;
      let staff: Awaited<ReturnType<typeof staffUser>>;

      const opts = (headers: object) => ({ headers, validateStatus: () => true });
      const headers = (s: { authorization: string }) => ({
        authorization: s.authorization,
        "x-publishable-api-key": pk,
      });
      const path = (orderId: string) => `/store/orders/${orderId}/return-request`;

      /** A customer and their bearer headers for the store API. */
      async function shopper() {
        const customer = await container
          .resolve(Modules.CUSTOMER)
          .createCustomers({ email: `return${Date.now()}${Math.random()}@example.test` });
        const { jwtSecret } = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE)
          .projectConfig.http as { jwtSecret: string };
        const token = generateJwtToken(
          {
            actor_id: customer.id,
            actor_type: "customer",
            auth_identity_id: "",
            app_metadata: { customer_id: customer.id },
          },
          { secret: jwtSecret, expiresIn: "1h" },
        );
        return {
          customerId: customer.id,
          authorization: `Bearer ${token}`,
          "x-publishable-api-key": pk,
        };
      }

      /** Business settings → Support → Replacement period (days); null = not offered. */
      async function setWindow(days: number | null) {
        const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        const [row] = await settings.listShopSettings({ key: "business" });
        const value = row!.value as { support: Record<string, unknown> };
        await replaceSettingValue(container, row!.id, {
          ...value,
          support: { ...value.support, return_period_days: days },
        });
      }

      /** The customer's order for two units; delivered unless `deliver` is false. */
      async function order(owner: { customerId: string }, deliver = true) {
        const placed = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          variantId,
          quantity: 2,
        });
        const id = placed.order.id;
        await container.resolve(Modules.ORDER).updateOrders(id, { customer_id: owner.customerId });
        const read = async () =>
          (await api.get(`/admin/orders/${id}?fields=id,*items,*fulfillments`, opts(staff.headers)))
            .data.order;
        const itemId = (await read()).items[0].id as string;
        if (!deliver) return { id, itemId, fulfillmentId: "" };
        const items = [{ id: itemId, quantity: 2 }];
        const post = (p: string, body: object = {}) => api.post(p, body, opts(staff.headers));
        expect(
          (await post(`/admin/orders/${id}/fulfillments`, { items, location_id: location })).status,
        ).toBe(200);
        const fulfillmentId = (await read()).fulfillments[0].id as string;
        const base = `/admin/orders/${id}/fulfillments/${fulfillmentId}`;
        await post(`${base}/shipments`, {
          items,
          labels: [{ tracking_number: "RR-1", tracking_url: "", label_url: "" }],
        });
        expect((await post(`${base}/mark-as-delivered`)).status).toBe(200);
        return { id, itemId, fulfillmentId };
      }

      const reason = async (value = "dead_on_arrival") =>
        (await container.resolve(Modules.ORDER).listReturnReasons({ value }))[0]!.id;

      const returnsOf = async (orderId: string) =>
        (
          await api.get(
            `/admin/returns?order_id=${orderId}&fields=id,status,location_id,metadata,created_by,*items,*items.reason`,
            opts(staff.headers),
          )
        ).data.returns;

      const stocked = async () =>
        Number(
          (
            await container
              .resolve(Modules.INVENTORY)
              .listInventoryLevels({ inventory_item_id: inventoryItemId, location_id: location })
          )[0]!.stocked_quantity,
        );

      const auditOf = (action: string) =>
        container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE).listAuditEntries({ action });

      beforeEach(async () => {
        resetRateLimits();
        container = getContainer();
        await seedRoles(container);
        const seeded = await seedStore(container, client!);
        await seedSettings(container, client!);
        await setWindow(7);
        pk = seeded.publishableKey;
        location = seeded.locationIds[0]!;
        staff = await staffUser(container, "owner");
        const [profile] = await container
          .resolve(Modules.FULFILLMENT)
          .listShippingProfiles({ type: "default" });
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Returnable camera",
                thumbnail: "https://media.example.test/cam.webp",
                status: ProductStatus.PUBLISHED,
                shipping_profile_id: profile!.id,
                sales_channels: [{ id: seeded.salesChannelId }],
                options: [{ title: "Default", values: ["Default"] }],
                variants: [
                  {
                    title: "Default",
                    sku: "RR-CAM-1",
                    options: { Default: "Default" },
                    manage_inventory: true,
                    prices: [{ currency_code: "bdt", amount: 5000 }],
                  },
                ],
              },
            ],
          },
        });
        variantId = result[0]!.variants[0]!.id;
        const inventory = container.resolve(Modules.INVENTORY);
        inventoryItemId = (await inventory.listInventoryItems({ sku: "RR-CAM-1" }))[0]!.id;
        await inventory.createInventoryLevels([
          { inventory_item_id: inventoryItemId, location_id: location, stocked_quantity: 10 },
        ]);
      });

      /** Totals and payment rows of the order: a request must leave every one of them alone. */
      const money = async (orderId: string) => {
        const o = (
          await api.get(
            `/admin/orders/${orderId}?fields=id,version,total,payment_status,*summary,*payment_collections,*payment_collections.payments,*payment_collections.payments.refunds`,
            opts(staff.headers),
          )
        ).data.order;
        return {
          version: o.version,
          total: o.total,
          payment_status: o.payment_status,
          current_order_total: o.summary.current_order_total,
          collections: o.payment_collections.map(
            (c: { id: string; status: string; amount: number; payments: object[] }) => ({
              id: c.id,
              status: c.status,
              amount: c.amount,
              payments: c.payments.map((p) => {
                const pay = p as Record<string, unknown>;
                return {
                  id: pay.id,
                  amount: pay.amount,
                  canceled_at: pay.canceled_at,
                  captured_at: pay.captured_at,
                  refunds: pay.refunds,
                };
              }),
            }),
          ),
        };
      };

      const preview = async (orderId: string) =>
        (await api.get(`/admin/orders/${orderId}/preview`, opts(staff.headers))).data.order;

      const rows = async (sql: string, bindings: unknown[]) =>
        (
          await (
            container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
              raw: (s: string, b: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
            }
          ).raw(sql, bindings)
        ).rows;

      /** What the customer and a guest with the order's number and phone read about its returns. */
      async function shown(orderId: string, me: Awaited<ReturnType<typeof shopper>>) {
        resetRateLimits();
        const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "order",
          fields: ["display_id", "shipping_address.phone"],
          filters: { id: orderId },
        });
        const o = data[0] as never as { display_id: number; shipping_address: { phone: string } };
        const mine = await api.get(`/store/orders/${orderId}/tracking`, opts(headers(me)));
        const guest = await api.post(
          "/store/orders/lookup",
          { display_id: o.display_id, phone: o.shipping_address.phone },
          opts({ "x-publishable-api-key": pk }),
        );
        expect([mine.status, guest.status]).toEqual([200, 200]);
        expect(guest.data.order.returns).toEqual(mine.data.order.returns);
        for (const r of mine.data.order.returns) {
          // Only these: no id, staff id, internal note or reason; staff's message when there is one.
          const { message, ...rest } = r;
          expect(rest).toEqual({ state: expect.any(String), begun_at: expect.any(String) });
          if ("message" in r) expect(message).toEqual(expect.any(String));
        }
        return mine.data.order.returns.map((r: { state: string }) => r.state);
      }

      it("an uncaptured COD order: the request is an open return staff confirm; totals and payment untouched", async () => {
        const me = await shopper();
        const { id, itemId } = await order(me);
        const reasonId = await reason();
        expect(
          (
            await api.post(
              "/admin/settings/order_alerts",
              { value: { emails: ["orders@example.test"] } },
              opts(staff.headers),
            )
          ).status,
        ).toBe(200);

        const before = await api.get(path(id), opts(headers(me)));
        expect(before.status).toBe(200);
        expect(before.headers["cache-control"]).toBe("no-store");
        expect(before.data.return_request).toMatchObject({
          eligible: true,
          block: null,
          window_days: 7,
          deadline: expect.any(String),
          requested: false,
          items: [
            {
              id: itemId,
              title: "Returnable camera",
              thumbnail: "https://media.example.test/cam.webp",
              returnable_quantity: 2,
            },
          ],
        });
        expect(before.data.return_request).not.toHaveProperty("location_id");
        expect(before.data.return_request).not.toHaveProperty("open_change");
        expect(
          before.data.return_request.reasons.map(
            (r: { value: string; label: { en: string; bn: string } }) => [r.value, r.label],
          ),
        ).toEqual(RETURN_REASONS.map((r) => [r.value, { en: r.label, bn: r.label_bn }]));

        // Cash on delivery, delivered, not captured yet: one authorized collection and payment.
        const moneyBefore = await money(id);
        expect(await shown(id, me)).toEqual([]);
        expect(moneyBefore.collections).toHaveLength(1);
        expect(moneyBefore.collections[0]).toMatchObject({ status: "authorized" });
        expect(moneyBefore.collections[0].payments).toHaveLength(1);
        expect(moneyBefore.collections[0].payments[0]).toMatchObject({
          canceled_at: null,
          captured_at: null,
          refunds: [],
        });

        const res = await api.post(
          path(id),
          { items: [{ id: itemId, quantity: 1 }], reason_id: reasonId, note: `  ${NOTE} ` },
          opts(headers(me)),
        );
        expect(res.status).toBe(200);
        expect(res.data).toEqual({ return: { id: expect.any(String), status: "open" } });
        const returnId = res.data.return.id as string;

        expect(await shown(id, me)).toEqual(["asked"]);

        // Security review of PR 1680: nothing about the money or the order moved.
        expect(await money(id)).toEqual(moneyBefore);
        expect(await stocked()).toBe(8);

        // The native return, open and not confirmed, at the shipping location; the admin's
        // "Request return" screen reads it from the order preview: item, quantity, reason, note.
        const [open] = await returnsOf(id);
        expect(await returnsOf(id)).toHaveLength(1);
        expect(open).toMatchObject({
          id: returnId,
          status: "open",
          location_id: location,
          metadata: { requested_by: "customer" },
          created_by: me.customerId,
          items: [],
        });
        const pending = await preview(id);
        expect(pending.order_change).toMatchObject({
          change_type: "return_request",
          status: "pending",
          return_id: returnId,
        });
        const action = pending.items
          .flatMap((i: { actions?: object[] }) => i.actions ?? [])
          .find((a: { action: string }) => a.action === "RETURN_ITEM");
        expect(action).toMatchObject({
          return_id: returnId,
          internal_note: NOTE,
          details: { reference_id: itemId, quantity: 1, reason_id: reasonId },
        });

        // Staff alert queued to the order-alert address, without the note.
        const mails = (await container
          .resolve(Modules.NOTIFICATION)
          .listNotifications({ resource_id: id })) as unknown as {
          to: string;
          template: string;
          data: unknown;
        }[];
        const alert = mails.find((m) => m.template === "staff-return-request");
        expect(alert).toMatchObject({ to: "orders@example.test" });
        expect(JSON.stringify(alert)).not.toContain(NOTE);

        // Audited as the shopper: what was asked, never the note's text, no IP or browser.
        const [entry] = await auditOf("order.return_request");
        expect(entry).toMatchObject({
          entity_type: "order",
          entity_id: id,
          actor_user_id: null,
          actor_role: "customer",
          ip: null,
          user_agent: null,
          after: {
            return_id: returnId,
            reason_id: reasonId,
            items: [{ id: itemId, quantity: 1 }],
            note_given: true,
          },
        });
        expect(JSON.stringify(entry)).not.toContain(NOTE);

        // While it waits for staff: no second request, and the page says it is pending.
        const again = await api.post(
          path(id),
          { items: [{ id: itemId, quantity: 1 }], reason_id: reasonId },
          opts(headers(me)),
        );
        expect(again.status).toBe(409);
        expect(again.data).toMatchObject({ code: "return_not_allowed", reason: "request_pending" });
        expect((await api.get(path(id), opts(headers(me)))).data.return_request).toMatchObject({
          eligible: false,
          block: "request_pending",
          requested: true,
          items: [],
          reasons: [],
        });
        expect(await returnsOf(id)).toHaveLength(1);

        // The personal-data export holds the customer's words (privacy data map, section 2).
        const exported = await api.get(
          `/admin/customers/${me.customerId}/personal-data`,
          opts(staff.headers),
        );
        expect(exported.status).toBe(200);
        expect(exported.data.return_notes).toEqual([
          expect.objectContaining({ note: NOTE, order_number: expect.anything() }),
        ]);

        // Staff confirm it with Medusa's own route: now it is a requested return with the note.
        const post = (p: string, body: object = {}) => api.post(p, body, opts(staff.headers));
        expect((await post(`/admin/returns/${returnId}/request`)).status).toBe(200);
        const [confirmed] = await returnsOf(id);
        expect(confirmed).toMatchObject({ id: returnId, status: "requested" });
        expect(confirmed.items).toHaveLength(1);
        expect(confirmed.items[0]).toMatchObject({
          item_id: itemId,
          quantity: 1,
          note: NOTE,
          reason: { value: "dead_on_arrival" },
        });

        expect(await shown(id, me)).toEqual(["accepted"]);

        // One unit is left: two are refused, one more is asked for, and staff cancel that one.
        resetRateLimits();
        const tooMany = await api.post(
          path(id),
          { items: [{ id: itemId, quantity: 2 }], reason_id: reasonId },
          opts(headers(me)),
        );
        expect(tooMany.status).toBe(400);
        expect((await api.get(path(id), opts(headers(me)))).data.return_request).toMatchObject({
          eligible: true,
          requested: true,
          items: [{ id: itemId, returnable_quantity: 1 }],
        });
        const second = await api.post(
          path(id),
          { items: [{ id: itemId, quantity: 1 }], reason_id: reasonId, note: NOTE_2 },
          opts(headers(me)),
        );
        expect(second.status).toBe(200);
        expect(await shown(id, me)).toEqual(["asked", "accepted"]);
        expect(
          (await api.delete(`/admin/returns/${second.data.return.id}/request`, opts(staff.headers)))
            .status,
        ).toBe(200);
        expect((await preview(id)).order_change ?? null).toBeNull();
        expect((await api.get(path(id), opts(headers(me)))).data.return_request).toMatchObject({
          eligible: true,
          items: [{ id: itemId, returnable_quantity: 1 }],
        });
        expect(await auditOf("order.return_request")).toHaveLength(2);

        expect(await shown(id, me)).toEqual(["declined", "accepted"]);

        // Staff receive the confirmed one with Medusa's own flow: the unit is back in stock.
        expect((await post(`/admin/returns/${returnId}/receive`)).status).toBe(200);
        expect(
          (
            await post(`/admin/returns/${returnId}/receive-items`, {
              items: [{ id: itemId, quantity: 1 }],
            })
          ).status,
        ).toBe(200);
        expect((await post(`/admin/returns/${returnId}/receive/confirm`)).status).toBe(200);
        expect(await stocked()).toBe(9);
        expect(await shown(id, me)).toEqual(["declined", "received"]);

        // Every note still held is exported once, the cancelled request's too.
        const all = await api.get(
          `/admin/customers/${me.customerId}/personal-data`,
          opts(staff.headers),
        );
        expect(all.data.return_notes.map((r: { note: string }) => r.note)).toEqual([NOTE, NOTE_2]);

        // Erase: the notes are gone from the return item and from the changes' actions.
        const noteRows = () =>
          rows(
            `select a.internal_note as note from order_change_action a
              where a.order_id = ? and a.internal_note is not null
             union all
             select ri.note from return_item ri join "return" r on r.id = ri.return_id
              where r.order_id = ? and ri.note is not null`,
            [id, id],
          );
        expect((await noteRows()).map((r) => r.note).sort()).toEqual([NOTE, NOTE, NOTE_2]);
        // No return is open any more, but the cash for the unit they kept is: the Owner confirms.
        const unread = await eraseCustomer(api, me.customerId, staff.headers);
        expect(unread.status).toBe(409);
        expect(await noteRows()).toHaveLength(3);
        const { points, tick } = await readOpenPoints(api, me.customerId, staff.headers);
        expect([points.open_returns, points.unpaid.length]).toEqual([[], 1]);
        const erased = await eraseCustomer(api, me.customerId, staff.headers, tick);
        expect(erased.status).toBe(200);
        expect(await noteRows()).toEqual([]);
      });

      it("a change staff already have open: a clear refusal, and nothing is created", async () => {
        const me = await shopper();
        const { id, itemId } = await order(me);
        const body = { items: [{ id: itemId, quantity: 1 }], reason_id: await reason() };

        // Staff start an order edit and leave it open.
        const edit = await api.post("/admin/order-edits", { order_id: id }, opts(staff.headers));
        expect(edit.status).toBe(200);
        const moneyBefore = await money(id);

        const res = await api.post(path(id), body, opts(headers(me)));
        expect(res.status).toBe(409);
        expect(res.data).toMatchObject({ code: "return_not_allowed", reason: "change_open" });
        expect((await api.get(path(id), opts(headers(me)))).data.return_request).toMatchObject({
          eligible: false,
          block: "change_open",
          requested: false,
          items: [],
        });
        expect(await returnsOf(id)).toEqual([]);
        expect(await auditOf("order.return_request")).toEqual([]);
        expect(await money(id)).toEqual(moneyBefore);

        // The edit is cancelled, and staff begin a return themselves: also "change open", not
        // the customer's own request.
        expect((await api.delete(`/admin/order-edits/${id}`, opts(staff.headers))).status).toBe(
          200,
        );
        const begun = await api.post("/admin/returns", { order_id: id }, opts(staff.headers));
        expect(begun.status).toBe(200);
        expect((await api.post(path(id), body, opts(headers(me)))).data.reason).toBe("change_open");

        // What staff write on a return of their own is not in the customer's export.
        const added = await api.post(
          `/admin/returns/${begun.data.return.id}/request-items`,
          { items: [{ id: itemId, quantity: 1, internal_note: "Staff only" }] },
          opts(staff.headers),
        );
        expect(added.status).toBe(200);
        const exported = await api.get(
          `/admin/customers/${me.customerId}/personal-data`,
          opts(staff.headers),
        );
        expect(exported.data.return_notes).toEqual([]);
      });

      /** The first payment of the order, its refund rows and the order's refund entries. */
      const refunds = async (orderId: string) => {
        const [payment] = (await money(orderId)).collections[0].payments;
        return {
          paymentId: payment!.id as string,
          rows: (await rows(`select id from refund where payment_id = ?`, [payment!.id])).length,
          ledger: (
            await rows(
              `select id from order_transaction where order_id = ? and reference = 'refund'`,
              [orderId],
            )
          ).length,
        };
      };
      const openChanges = async (orderId: string) =>
        (
          await rows(
            `select id from order_change
              where order_id = ? and status in ('pending', 'requested') and deleted_at is null`,
            [orderId],
          )
        ).length;

      it("no refund or credit line while a change is open: a clear 409 and nothing written", async () => {
        const me = await shopper();
        const { id, itemId } = await order(me);
        const post = (p: string, body: object = {}) => api.post(p, body, opts(staff.headers));
        const { paymentId } = await refunds(id);
        expect((await post(`/admin/payments/${paymentId}/capture`)).status).toBe(200);
        const refused = async (what: string) => {
          for (const res of [
            await post(`/admin/payments/${paymentId}/refund`, { amount: 5000 }),
            await post(`/admin/orders/${id}/credit-lines`, {
              amount: 100,
              reference: "goodwill",
              reference_id: "goodwill_1",
            }),
          ]) {
            expect(res.status).toBe(409);
            expect(res.data).toMatchObject({ code: "order_change_open" });
            expect(res.data.message).toMatch(
              new RegExp(
                `^One step on this order is not finished yet: ${what}\\. .* / .*বাতিল করুন।$`,
              ),
            );
          }
          expect(await refunds(id)).toMatchObject({ rows: 0, ledger: 0 });
          expect(await rows(`select id from order_credit_line where order_id = ?`, [id])).toEqual(
            [],
          );
        };

        const asked = await api.post(
          path(id),
          { items: [{ id: itemId, quantity: 1 }], reason_id: await reason() },
          opts(headers(me)),
        );
        expect(asked.status).toBe(200);
        await refused("return");
        await api.delete(`/admin/returns/${asked.data.return.id}/request`, opts(staff.headers));

        await openEdit(api, staff.headers, id);
        await refused("order edit");
        await api.delete(`/admin/order-edits/${id}`, opts(staff.headers));

        // Nothing open: one refund, once in both places.
        const ok = await post(`/admin/payments/${paymentId}/refund`, { amount: 5000 });
        expect(ok.status).toBe(200);
        expect(await refunds(id)).toMatchObject({ rows: 1, ledger: 1 });
      });

      /** What a step may not change by ending an empty change. */
      const orderNow = async (orderId: string) => ({
        money: await money(orderId),
        order: await rows(`select version, status from "order" where id = ?`, [orderId]),
        returns: await rows(
          `select id, status from "return" where order_id = ? and deleted_at is null`,
          [orderId],
        ),
      });
      const ended = async () =>
        (await auditOf("order.empty_change_ended")).map(
          (e) => (e.before as { change_type: string }).change_type,
        );

      it("a received return with a second, empty receipt open: the refund goes through once (issue 2087)", async () => {
        const me = await shopper();
        const { id, itemId } = await order(me);
        const post = (p: string, body: object = {}) => api.post(p, body, opts(staff.headers));
        const items = [{ id: itemId, quantity: 2 }];
        const { paymentId } = await refunds(id);
        expect((await post(`/admin/payments/${paymentId}/capture`)).status).toBe(200);
        const begun = await post("/admin/returns", { order_id: id, location_id: location });
        const one = `/admin/returns/${begun.data.return.id}`;
        for (const [step, body] of [
          ["request-items", { items }],
          ["request", {}],
          ["receive", {}],
          ["receive-items", { items }],
          ["receive/confirm", {}],
          ["receive", {}], // what Medusa's page did by itself after the confirmation
        ] as const) {
          expect([step, (await post(`${one}/${step}`, body)).status]).toEqual([step, 200]);
        }
        expect(await openChanges(id)).toBe(1);
        const before = await orderNow(id);
        expect(before.returns).toMatchObject([{ status: "received" }]);

        // A role that may not refund ends nothing.
        const sales = await staffUser(container, "sales_showroom");
        const refund = `/admin/payments/${paymentId}/refund`;
        expect((await api.post(refund, { amount: 5000 }, opts(sales.headers))).status).toBe(403);
        expect(await openChanges(id)).toBe(1);

        // Any refused refund still ends it, and changes nothing else.
        expect((await post(refund, { amount: 999_999 })).status).toBeGreaterThanOrEqual(400);
        expect(await openChanges(id)).toBe(0);
        expect(await orderNow(id)).toEqual(before);

        expect((await post(`${one}/receive`)).status).toBe(200);
        expect((await post(refund, { amount: 5000 })).status).toBe(200);
        expect(await refunds(id)).toMatchObject({ rows: 1, ledger: 1 });
        expect(await openChanges(id)).toBe(0);
        expect(await ended()).toEqual(["return_receive", "return_receive"]);
        expect(await auditOf("order.empty_change_ended")).toEqual([
          expect.objectContaining({ entity_id: id, actor_user_id: staff.user.id }),
          expect.objectContaining({ entity_id: id, actor_user_id: staff.user.id }),
        ]);
      });

      it("every kind of empty change is ended by the next step; one with a line stays and is named", async () => {
        const me = await shopper();
        const { id, itemId } = await order(me);
        const post = (p: string, body: object = {}) => api.post(p, body, opts(staff.headers));
        const { paymentId } = await refunds(id);
        expect((await post(`/admin/payments/${paymentId}/capture`)).status).toBe(200);
        const items = [{ id: itemId, quantity: 1 }];
        // Another amount each time: the same one twice within a minute is refused as a repeat.
        let amount = 100;
        const refund = () => post(`/admin/payments/${paymentId}/refund`, { amount: amount++ });
        const kinds = [
          ["edit", "order edit", "/admin/order-edits", {}],
          ["return_request", "return", "/admin/returns", {}],
          ["claim", "claim", "/admin/claims", { type: "replace" }],
          ["exchange", "exchange", "/admin/exchanges", {}],
        ] as const;
        type Made = Record<"return" | "claim" | "exchange", { id: string } | undefined>;
        type Step = [path: string, body: object];
        const lines = (made: Made): Record<string, Step> => ({
          edit: [`/admin/order-edits/${id}/items/item/${itemId}`, { quantity: 3 }],
          return_request: [`/admin/returns/${made.return?.id}/request-items`, { items }],
          claim: [`/admin/claims/${made.claim?.id}/claim-items`, { items }],
          exchange: [`/admin/exchanges/${made.exchange?.id}/inbound/items`, { items }],
        });
        const cancel = (made: Made): Record<string, string> => ({
          edit: `/admin/order-edits/${id}`,
          return_request: `/admin/returns/${made.return?.id}/request`,
          claim: `/admin/claims/${made.claim?.id}/request`,
          exchange: `/admin/exchanges/${made.exchange?.id}/request`,
        });
        const confirm = (made: Made): Record<string, Step> => ({
          ...Object.fromEntries(Object.entries(cancel(made)).map(([k, p]) => [k, [p, {}]])),
          edit: [`/admin/order-edits/${id}/confirm`, {}],
        });
        let refunded = 0;
        for (const [kind, name, route, input] of kinds) {
          const begin = () => post(route, { order_id: id, ...input });
          const first = await begin();
          expect([kind, first.status]).toEqual([kind, 200]);
          // The next begin replaces it, and the refund ends the replacement.
          const again = await begin();
          expect([kind, again.status, await openChanges(id)]).toEqual([kind, 200, 1]);
          expect([kind, (await refund()).status]).toEqual([kind, 200]);
          refunded++;
          expect([kind, await openChanges(id)]).toEqual([kind, 0]);
          // Whoever still has one of the two forms open is told so in plain words.
          for (const form of [first, again]) {
            for (const res of [
              await post(...lines(form.data)[kind]!),
              await post(...confirm(form.data)[kind]!),
              await api.delete(cancel(form.data)[kind]!, opts(staff.headers)),
            ]) {
              expect([kind, res.status, res.data.code]).toEqual([kind, 409, "order_change_closed"]);
              expect(res.data.message).toMatch(
                /^Nothing was saved: this form is already closed\. .* শুরু করুন।$/,
              );
            }
          }

          // With a line in it: refused by name, and still there.
          const made = await begin();
          expect([kind, (await post(...lines(made.data)[kind]!)).status]).toEqual([kind, 200]);
          const no = await refund();
          expect([kind, no.status, no.data.message.split(" / ")[0]]).toEqual([
            kind,
            409,
            `One step on this order is not finished yet: ${name}. Confirm or cancel it first.`,
          ]);
          expect([kind, await openChanges(id)]).toEqual([kind, 1]);
          expect([
            kind,
            (await api.delete(cancel(made.data)[kind]!, opts(staff.headers))).status,
          ]).toEqual([kind, 200]);
        }
        expect(await refunds(id)).toMatchObject({ rows: refunded, ledger: refunded });
        expect((await ended()).sort()).toEqual(kinds.flatMap(([k]) => [k, k]).sort());

        // A colleague's note counts as well.
        const noted = { order_id: id, internal_note: "Customer calls back at 5" };
        expect((await post("/admin/order-edits", noted)).status).toBe(200);
        expect((await refund()).status).toBe(409);
        expect(await openChanges(id)).toBe(1);
      });

      it("an empty edit does not stop packing, handing over, delivery or the cancel; a real one stops packing", async () => {
        const me = await shopper();
        const post = (p: string, body: object = {}) => api.post(p, body, opts(staff.headers));
        const begin = async (orderId: string) =>
          expect((await post("/admin/order-edits", { order_id: orderId })).status).toBe(200);
        const { id, itemId } = await order(me, false);
        const items = [{ id: itemId, quantity: 2 }];
        const pack = () =>
          post(`/admin/orders/${id}/fulfillments`, { items, location_id: location });

        await openEdit(api, staff.headers, id);
        const no = await pack();
        expect([no.status, no.data.code]).toEqual([409, "order_change_open"]);
        await api.delete(`/admin/order-edits/${id}`, opts(staff.headers));

        await begin(id);
        expect((await pack()).status).toBe(200);
        const [f] = await rows(
          `select fulfillment_id as id from order_fulfillment where order_id = ?`,
          [id],
        );
        const parcel = `/admin/orders/${id}/fulfillments/${f!.id}`;
        await begin(id);
        const labels = [{ tracking_number: "RR-123456", tracking_url: "", label_url: "" }];
        const shipped = await post(`${parcel}/shipments`, { items, labels });
        expect([shipped.status, shipped.data.message]).toEqual([200, undefined]);
        await begin(id);
        expect((await post(`${parcel}/mark-as-delivered`)).status).toBe(200);
        expect(await openChanges(id)).toBe(0);

        const other = await order(me, false);
        await begin(other.id);
        expect((await post(`/admin/orders/${other.id}/cancel`)).status).toBe(200);
        expect(await ended()).toEqual(["edit", "edit", "edit", "edit"]);
      });

      it("a first line added while a refund runs is never lost", async () => {
        const me = await shopper();
        const { id, itemId } = await order(me);
        const post = (p: string, body: object = {}) => api.post(p, body, opts(staff.headers));
        const { paymentId } = await refunds(id);
        expect((await post(`/admin/payments/${paymentId}/capture`)).status).toBe(200);
        for (const lineFirst of [true, false, true, false]) {
          const made = (await post("/admin/returns", { order_id: id })).data.return.id as string;
          const line = () =>
            post(`/admin/returns/${made}/request-items`, { items: [{ id: itemId, quantity: 1 }] });
          const refund = () => post(`/admin/payments/${paymentId}/refund`, { amount: 100 });
          const [added, refunded] = lineFirst
            ? await Promise.all([line(), refund()])
            : (await Promise.all([refund(), line()])).reverse();
          // Either the line is in and the refund is refused, or the return ended before it.
          const kept = added!.status === 200;
          expect([kept, refunded!.status, await openChanges(id)]).toEqual([
            kept,
            kept ? 409 : 200,
            kept ? 1 : 0,
          ]);
          if (kept) await api.delete(`/admin/returns/${made}/request`, opts(staff.headers));
        }
      });

      it("two parcels: no request until both are delivered, so staff can finish the order", async () => {
        const me = await shopper();
        const { id, itemId } = await order(me, false);
        const post = (p: string, body: object = {}) => api.post(p, body, opts(staff.headers));
        const items = [{ id: itemId, quantity: 1 }];
        const body = { items, reason_id: await reason() };
        const block = async () =>
          (await api.get(path(id), opts(headers(me)))).data.return_request.block;
        const parcels = async (): Promise<string[]> =>
          (
            await api.get(`/admin/orders/${id}?fields=id,*fulfillments`, opts(staff.headers))
          ).data.order.fulfillments.map((f: { id: string }) => f.id);
        const pack = async () => {
          const had = await parcels();
          expect(
            (await post(`/admin/orders/${id}/fulfillments`, { items, location_id: location }))
              .status,
          ).toBe(200);
          return (await parcels()).find((f) => !had.includes(f))!;
        };
        const deliver = async (f: string) =>
          expect(
            (await post(`/admin/orders/${id}/fulfillments/${f}/mark-as-delivered`)).status,
          ).toBe(200);

        await deliver(await pack());
        expect(await block()).toBe("not_delivered"); // the second unit is not packed
        const early = await api.post(path(id), body, opts(headers(me)));
        expect([early.status, early.data.reason]).toEqual([409, "not_delivered"]);
        const second = await pack();
        expect(await block()).toBe("not_delivered"); // packed, not delivered
        expect(await returnsOf(id)).toEqual([]);
        await deliver(second);
        expect(await block()).toBeNull();
        expect((await api.post(path(id), body, opts(headers(me)))).status).toBe(200);
      });

      it("parallel requests on one order: one return, the others are told it is pending", async () => {
        const me = await shopper();
        const { id, itemId } = await order(me);
        const body = { items: [{ id: itemId, quantity: 1 }], reason_id: await reason() };
        const all = await Promise.all(
          Array.from({ length: 4 }, () => api.post(path(id), body, opts(headers(me)))),
        );
        expect(all.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
        for (const r of all.filter((x) => x.status === 409)) {
          expect(r.data.reason).toBe("request_pending");
        }
        expect(await openChanges(id)).toBe(1);
        expect(await returnsOf(id)).toHaveLength(1);
        expect(await auditOf("order.return_request")).toHaveLength(1);
      });

      it("a request and a staff change at the same moment: never two open changes", async () => {
        const me = await shopper();
        const { id, itemId } = await order(me);
        const body = { items: [{ id: itemId, quantity: 1 }], reason_id: await reason() };
        const begin: [string, object][] = [
          ["/admin/order-edits", { order_id: id }],
          ["/admin/returns", { order_id: id }],
          ["/admin/claims", { order_id: id, type: "replace" }],
          ["/admin/exchanges", { order_id: id }],
        ];
        for (const [route, input] of begin) {
          for (const customerFirst of [true, false]) {
            resetRateLimits();
            const ask = () => api.post(path(id), body, opts(headers(me)));
            const staffBegins = () => api.post(route, input, opts(staff.headers));
            const calls = customerFirst ? [ask(), staffBegins()] : [staffBegins(), ask()];
            const ok = (await Promise.all(calls)).filter((r) => r.status === 200);
            expect([route, ok.length, await openChanges(id)]).toEqual([route, 1, 1]);
            // Close it for the next round, without counting as a request staff cancelled.
            await rows(`update order_change set status = 'canceled' where order_id = ?`, [id]);
          }
        }
      });

      it("after staff cancelled two requests on an order, the next one is by phone", async () => {
        const me = await shopper();
        const { id, itemId } = await order(me);
        const body = { items: [{ id: itemId, quantity: 1 }], reason_id: await reason() };
        for (let i = 0; i < 2; i++) {
          const asked = await api.post(path(id), body, opts(headers(me)));
          expect(asked.status).toBe(200);
          const cancelled = await api.delete(
            `/admin/returns/${asked.data.return.id}/request`,
            opts(staff.headers),
          );
          expect(cancelled.status).toBe(200);
        }
        expect(await shown(id, me)).toEqual(["declined"]);
        const third = await api.post(path(id), body, opts(headers(me)));
        expect([third.status, third.data.reason]).toEqual([409, "request_limit"]);
        expect(await openChanges(id)).toBe(0);
      });

      it("a return staff cancel after accepting it reads as closed; their own drafts are not shown", async () => {
        const me = await shopper();
        const { id, itemId } = await order(me);
        const post = (p: string, body: object = {}) => api.post(p, body, opts(staff.headers));
        const asked = await api.post(
          path(id),
          { items: [{ id: itemId, quantity: 1 }], reason_id: await reason() },
          opts(headers(me)),
        );
        expect((await post(`/admin/returns/${asked.data.return.id}/request`)).status).toBe(200);
        expect((await post(`/admin/returns/${asked.data.return.id}/cancel`)).status).toBe(200);
        expect(await shown(id, me)).toEqual(["closed"]);

        const draft = await post("/admin/returns", { order_id: id, location_id: location });
        expect(draft.status).toBe(200);
        expect(await shown(id, me)).toEqual(["closed"]);
        const added = await post(`/admin/returns/${draft.data.return.id}/request-items`, {
          items: [{ id: itemId, quantity: 1 }],
        });
        expect(added.status).toBe(200);
        expect((await post(`/admin/returns/${draft.data.return.id}/request`)).status).toBe(200);
        expect(await shown(id, me)).toEqual(["accepted"]);
      });

      // Issue 1835: what staff tell the customer about a return.
      const notice = (returnId: string, body: object, as = staff) =>
        api.post(`/admin/returns/${returnId}/notice`, body, opts(as.headers));
      const card = async (orderId: string) =>
        (await api.get(`/admin/orders/${orderId}/return-notices`, opts(staff.headers))).data
          .returns;
      const messages = async (orderId: string, me: Awaited<ReturnType<typeof shopper>>) =>
        (
          await api.get(`/store/orders/${orderId}/tracking`, opts(headers(me)))
        ).data.order.returns.map((r: { message?: string }) => r.message ?? null);
      /** The customer asks to return one unit. */
      const askedFor = async (
        id: string,
        itemId: string,
        me: Awaited<ReturnType<typeof shopper>>,
      ) => {
        resetRateLimits();
        const res = await api.post(
          path(id),
          { items: [{ id: itemId, quantity: 1 }], reason_id: await reason() },
          opts(headers(me)),
        );
        expect(res.status).toBe(200);
        return res.data.return.id as string;
      };
      const NOT_FOR_THIS =
        "A message is only for a return the customer asked for, after it was declined or cancelled.";

      it("a message on a declined request: saved, changed, removed; audited without its text; exported and erased", async () => {
        const me = await shopper();
        const { id, itemId } = await order(me);
        const moneyBefore = await money(id);
        const returnId = await askedFor(id, itemId, me);

        // Not decided yet: refused, and nothing is stored.
        const early = await notice(returnId, { message: "Too early" });
        expect([early.status, early.data.message]).toEqual([400, NOT_FOR_THIS]);
        const count = async () => (await rows("select id from return_notice", [])).length;
        expect(await count()).toBe(0);

        await api.delete(`/admin/returns/${returnId}/request`, opts(staff.headers));
        expect(await shown(id, me)).toEqual(["declined"]);
        expect(await messages(id, me)).toEqual([null]);

        const first = await notice(returnId, {
          message: "  The lens is scratched.\nPlease call.  ",
        });
        expect(first.status).toBe(200);
        expect(first.data).toEqual({
          return_notice: {
            return_id: returnId,
            message: "The lens is scratched.\nPlease call.",
            finished: false,
          },
        });
        expect(await messages(id, me)).toEqual(["The lens is scratched.\nPlease call."]);
        expect(await shown(id, me)).toEqual(["declined"]);

        // 500 Bangla characters fit, 501 do not; an unknown field and an empty body are refused.
        const long = "আ".repeat(500);
        expect((await notice(returnId, { message: long })).status).toBe(200);
        expect(await messages(id, me)).toEqual([long]);
        const over = await notice(returnId, { message: `${long}আ` });
        expect([over.status, over.data.message]).toEqual([
          400,
          "The message can have at most 500 characters.",
        ]);
        expect((await notice(returnId, { message: "x", note: "y" })).status).toBe(400);
        expect((await notice(returnId, {})).status).toBe(400);
        expect((await notice("return_unknown", { message: "x" })).status).toBe(404);

        // A request cannot be "finished".
        expect((await notice(returnId, { finished: true })).status).toBe(400);

        // Saving the same again changes nothing and is not audited again.
        expect((await notice(returnId, { message: long })).status).toBe(200);
        const entries = await auditOf("order.return_notice");
        expect(entries.map((e) => (e.after as { message: string }).message).sort()).toEqual([
          "changed",
          "set",
        ]);
        expect(entries[0]).toMatchObject({ entity_type: "order", entity_id: id });
        expect(entries[0]!.actor_email).toEqual(expect.stringContaining("@"));
        expect(entries[0]!.actor_user_id).toEqual(expect.any(String));
        const log = await rows(
          "select action, before::text || after::text as v from audit_entry",
          [],
        );
        expect(JSON.stringify(log)).not.toContain("lens");
        expect(JSON.stringify(log)).not.toContain("আআআ");
        // One entry per change: the general audit of core writes leaves this route alone.
        const about = log.map((l) => String(l.action)).filter((action) => /notice/.test(action));
        expect(about).toEqual(["order.return_notice", "order.return_notice"]);

        // Removed, then two staff members save at the same time: one row, no error.
        expect((await notice(returnId, { message: " " })).data.return_notice.message).toBeNull();
        expect(await messages(id, me)).toEqual([null]);
        const both = await Promise.all([
          notice(returnId, { message: "One" }),
          notice(returnId, { message: "Two" }),
        ]);
        expect(both.map((r) => r.status)).toEqual([200, 200]);
        expect(await count()).toBe(1);
        expect(["One", "Two"]).toContain((await messages(id, me))[0]);
        expect(await money(id)).toEqual(moneyBefore);

        // The table itself refuses what the route refuses.
        await expect(
          rows("update return_notice set message = repeat('x', 501) where return_id = ?", [
            returnId,
          ]),
        ).rejects.toThrow(/return_notice_message_check/);

        const exported = await api.get(
          `/admin/customers/${me.customerId}/personal-data`,
          opts(staff.headers),
        );
        expect(exported.data.return_messages).toEqual([
          {
            order_number: expect.anything(),
            message: expect.stringMatching(/^(One|Two)$/),
            finished_at: null,
            updated_at: expect.any(String),
          },
        ]);
        // A declined request is not an open point; the unpaid cash order is.
        const { points, tick } = await readOpenPoints(api, me.customerId, staff.headers);
        expect([points.open_returns, points.unpaid.length]).toEqual([[], 1]);
        const erased = await eraseCustomer(api, me.customerId, staff.headers, tick);
        expect(erased.data.erased.return_messages).toBe(1);
        expect(await rows("select message from return_notice", [])).toEqual([{ message: null }]);
      });

      it("a role without refunds.create writes nothing, and nobody without signing in", async () => {
        const me = await shopper();
        const { id, itemId } = await order(me);
        const returnId = await askedFor(id, itemId, me);
        await api.delete(`/admin/returns/${returnId}/request`, opts(staff.headers));
        const role = await staffUser(container, "order_manager");
        const refused = await notice(returnId, { message: "No" }, role);
        expect(refused.status).toBe(403);
        expect(await rows("select id from return_notice", [])).toEqual([]);
        const none = await api.post(
          `/admin/returns/${returnId}/notice`,
          { message: "No" },
          opts({}),
        );
        expect(none.status).toBe(401);
      });

      it("a message on a cancelled return; an older refusal is in the card, not on the customer's page", async () => {
        const me = await shopper();
        const { id, itemId } = await order(me);
        const post = (p: string, body: object = {}) => api.post(p, body, opts(staff.headers));
        const old = await askedFor(id, itemId, me);
        await api.delete(`/admin/returns/${old}/request`, opts(staff.headers));
        expect((await notice(old, { message: "Old reason" })).status).toBe(200);

        const next = await askedFor(id, itemId, me);
        expect((await post(`/admin/returns/${next}/request`)).status).toBe(200);
        expect((await notice(next, { message: "x" })).data.message).toBe(NOT_FOR_THIS);
        expect((await post(`/admin/returns/${next}/cancel`)).status).toBe(200);
        expect((await notice(next, { message: "New reason" })).status).toBe(200);

        expect(await shown(id, me)).toEqual(["closed"]);
        expect(await messages(id, me)).toEqual(["New reason"]);
        const begun_at = expect.any(String);
        const view = { begun_at, by_customer: true, partly_received: false };
        expect(await card(id)).toEqual([
          { ...view, id: next, state: "closed", message: "New reason", shown: true },
          { ...view, id: old, state: "declined", message: "Old reason", shown: false },
        ]);
      });

      it("no message on a return staff began, nor on an exchange's return", async () => {
        const me = await shopper();
        const { id, itemId } = await order(me);
        const post = async (p: string, body: object = {}) => {
          const res = await api.post(p, body, opts(staff.headers));
          expect([p, res.status, res.data.message]).toEqual([p, 200, undefined]);
          return res.data;
        };
        const items = [{ id: itemId, quantity: 1 }];
        const own = (await post("/admin/returns", { order_id: id, location_id: location })).return
          .id as string;
        await post(`/admin/returns/${own}/request-items`, { items });
        await post(`/admin/returns/${own}/request`);
        await post(`/admin/returns/${own}/cancel`);
        expect((await notice(own, { message: "x" })).data.message).toBe(NOT_FOR_THIS);
        expect(await card(id)).toEqual([]);

        const claim = (await post("/admin/claims", { order_id: id, type: "refund" })).claim
          .id as string;
        await post(`/admin/claims/${claim}/inbound/items`, { location_id: location, items });
        await post(`/admin/claims/${claim}/request`);
        const row = (await returnsOf(id)).find((r: { id: string }) => r.id !== own);
        await post(`/admin/returns/${row.id}/receive`);
        await post(`/admin/returns/${row.id}/receive-items`, { items });
        await post(`/admin/returns/${row.id}/receive/confirm`);
        for (const body of [{ message: "x" }, { finished: true }]) {
          expect((await notice(row.id, body)).status).toBe(400);
        }
        expect(await rows("select id from return_notice", [])).toEqual([]);
      });

      it("a received return is marked as finished and taken back, partly received too; no money moves", async () => {
        const me = await shopper();
        const { id, itemId } = await order(me);
        const post = async (p: string, body: object = {}) => {
          const res = await api.post(p, body, opts(staff.headers));
          expect([p, res.status, res.data.message]).toEqual([p, 200, undefined]);
        };
        const receive = async (returnId: string) => {
          await post(`/admin/returns/${returnId}/receive`);
          await post(`/admin/returns/${returnId}/receive-items`, {
            items: [{ id: itemId, quantity: 1 }],
          });
          await post(`/admin/returns/${returnId}/receive/confirm`);
        };
        resetRateLimits();
        const both = await api.post(
          path(id),
          { items: [{ id: itemId, quantity: 2 }], reason_id: await reason() },
          opts(headers(me)),
        );
        const returnId = both.data.return.id as string;
        await post(`/admin/returns/${returnId}/request`);
        expect((await notice(returnId, { finished: true })).data.message).toBe(
          "Only a return with received products can be marked as finished.",
        );

        // One of the two products is back: staff may finish it, the customer keeps the other.
        await receive(returnId);
        expect(await card(id)).toMatchObject([{ state: "received", partly_received: true }]);
        const moneyBefore = await money(id);
        expect((await notice(returnId, { finished: true })).data.return_notice).toEqual({
          return_id: returnId,
          message: null,
          finished: true,
        });
        expect(await shown(id, me)).toEqual(["finished"]);
        expect(await money(id)).toEqual(moneyBefore);
        // It is not a refusal: no message.
        expect((await notice(returnId, { message: "x" })).data.message).toBe(NOT_FOR_THIS);

        // The other product comes after all: still finished, until staff take it back.
        await receive(returnId);
        expect(await card(id)).toMatchObject([{ state: "finished", partly_received: false }]);
        expect(await shown(id, me)).toEqual(["finished"]);
        expect((await notice(returnId, { finished: false })).status).toBe(200);
        expect(await shown(id, me)).toEqual(["received"]);
        const entries = await auditOf("order.return_notice");
        expect(entries.map((e) => (e.after as { finished: boolean }).finished).sort()).toEqual([
          false,
          true,
        ]);
        expect(await rows("select count(*)::int as n from return_notice", [])).toEqual([{ n: 1 }]);
      });

      it("a return that is over does not hold its order in the queue's Returns tab (issue 1900)", async () => {
        const me = await shopper();
        const post = async (p: string, body: object = {}) => {
          const res = await api.post(p, body, opts(staff.headers));
          expect([p, res.status, res.data.message]).toEqual([p, 200, undefined]);
        };
        const requested = async () => {
          const { id, itemId } = await order(me);
          resetRateLimits();
          const res = await api.post(
            path(id),
            { items: [{ id: itemId, quantity: 2 }], reason_id: await reason() },
            opts(headers(me)),
          );
          const returnId = res.data.return.id as string;
          await post(`/admin/returns/${returnId}/request`);
          return { id, itemId, returnId };
        };
        const receiveOne = async (r: { itemId: string; returnId: string }) => {
          await post(`/admin/returns/${r.returnId}/receive`);
          await post(`/admin/returns/${r.returnId}/receive-items`, {
            items: [{ id: r.itemId, quantity: 1 }],
          });
          await post(`/admin/returns/${r.returnId}/receive/confirm`);
        };
        /** The order ids in the Returns tab; its count and the CSV must say the same. */
        const inReturnsTab = async () => {
          const get = async (p: string) => {
            const res = await api.get(p, opts(staff.headers));
            expect([p, res.status]).toEqual([p, 200]);
            return res.data;
          };
          const tab = await get("/admin/order-queue?tab=returns");
          const all = await get("/admin/order-queue?tab=all");
          const csv = ((await get("/admin/order-queue/export")) as string).trim().split("\r\n");
          const statuses = csv.slice(1).map((line) => line.split(",")[2]);
          const n = tab.orders.length as number;
          expect(tab.counts).toMatchObject({ returns: n, delivered: all.count - n });
          expect(statuses.filter((s) => s === "returns")).toHaveLength(n);
          expect(statuses.filter((s) => s === "delivered")).toHaveLength(all.count - n);
          return (tab.orders as { id: string }[]).map((o) => o.id).sort();
        };

        // The customer asked and nobody answered yet: in the tab. Staff decline it: out of it.
        const asked = await order(me);
        const askedId = await askedFor(asked.id, asked.itemId, me);
        expect(await inReturnsTab()).toEqual([asked.id]);
        await api.delete(`/admin/returns/${askedId}/request`, opts(staff.headers));
        expect(await inReturnsTab()).toEqual([]);

        const parts = await requested();
        const kept = await requested();
        const cancelled = await requested();
        const both = [parts.id, kept.id].sort();
        expect(await inReturnsTab()).toEqual([...both, cancelled.id].sort());
        await post(`/admin/returns/${cancelled.returnId}/cancel`);
        expect(await inReturnsTab()).toEqual(both);

        // One of two arrived: the order still waits.
        await receiveOne(parts);
        await receiveOne(kept);
        expect(await inReturnsTab()).toEqual(both);

        // The other one arrives on another day.
        await receiveOne(parts);
        expect(await inReturnsTab()).toEqual([kept.id]);

        // The customer keeps the other one: staff finish the return, and can take that back.
        expect((await notice(kept.returnId, { finished: true })).status).toBe(200);
        expect(await inReturnsTab()).toEqual([]);
        expect((await notice(kept.returnId, { finished: false })).status).toBe(200);
        expect(await inReturnsTab()).toEqual([kept.id]);
      });

      it("an exchange and a claim are not shown as a return, confirmed or received", async () => {
        const me = await shopper();
        const post = async (p: string, body: object = {}) => {
          const res = await api.post(p, body, opts(staff.headers));
          expect([p, res.status, res.data.message]).toEqual([p, 200, undefined]);
          return res.data;
        };
        for (const kind of ["exchange", "claim"] as const) {
          const { id, itemId } = await order(me);
          const type = kind === "claim" ? { type: "refund" } : {};
          const made = await post(`/admin/${kind}s`, { order_id: id, ...type });
          const path = `/admin/${kind}s/${made[kind].id}`;
          await post(`${path}/inbound/items`, {
            location_id: location,
            items: [{ id: itemId, quantity: 1 }],
          });
          if (kind === "exchange") {
            // Medusa wants a replacement in every exchange: the same product again.
            const { order: o } = (
              await api.get(`/admin/orders/${id}?fields=items.variant_id`, opts(staff.headers))
            ).data;
            await post(`${path}/outbound/items`, {
              items: [{ variant_id: o.items[0].variant_id, quantity: 1 }],
            });
          }
          await post(`${path}/request`);
          const [row] = await returnsOf(id);
          expect(row.status).toBe("requested");
          expect(await shown(id, me)).toEqual([]);

          await post(`/admin/returns/${row.id}/receive`);
          await post(`/admin/returns/${row.id}/receive-items`, {
            items: [{ id: itemId, quantity: 1 }],
          });
          await post(`/admin/returns/${row.id}/receive/confirm`);
          expect((await returnsOf(id))[0].status).toBe("received");
          expect(await shown(id, me)).toEqual([]);
        }
      });

      it("refuses another customer's order, an unknown order and a visitor, all without a trace", async () => {
        const me = await shopper();
        const other = await shopper();
        const { id, itemId } = await order(me);
        const body = { items: [{ id: itemId, quantity: 1 }], reason_id: await reason() };

        const theirs = await api.post(path(id), body, opts(headers(other)));
        const unknown = await api.post(path("order_does_not_exist"), body, opts(headers(other)));
        expect(theirs.status).toBe(404);
        expect(theirs.data).toEqual(unknown.data);
        expect(theirs.data).toEqual({ type: "not_found", message: "Order not found" });
        expect((await api.get(path(id), opts(headers(other)))).status).toBe(404);
        expect((await api.get(path(id), opts(headers(other)))).data).toEqual(theirs.data);

        const visitor = { "x-publishable-api-key": pk };
        expect((await api.post(path(id), body, opts(visitor))).status).toBe(401);
        expect((await api.get(path(id), opts(visitor))).status).toBe(401);

        expect(await returnsOf(id)).toEqual([]);
        expect(await auditOf("order.return_request")).toEqual([]);
      });

      it("refuses an undelivered order, a closed window, no window, and bad items, reasons and bodies", async () => {
        const me = await shopper();
        const reasonId = await reason();
        const ask = (orderId: string, body: object) =>
          api.post(path(orderId), body, opts(headers(me)));
        const refusal = (res: { status: number; data: { code?: string; reason?: string } }) => [
          res.status,
          res.data.code,
          res.data.reason,
        ];

        // Not delivered yet.
        const placed = await order(me, false);
        const one = (itemId: string) => ({
          items: [{ id: itemId, quantity: 1 }],
          reason_id: reasonId,
        });
        expect(refusal(await ask(placed.id, one(placed.itemId)))).toEqual([
          409,
          "return_not_allowed",
          "not_delivered",
        ]);
        expect(
          (await api.get(path(placed.id), opts(headers(me)))).data.return_request,
        ).toMatchObject({
          eligible: false,
          block: "not_delivered",
          deadline: null,
          items: [],
        });

        // Delivered: bad items, reasons and bodies are 400 and create nothing.
        const delivered = await order(me);
        const ok = one(delivered.itemId);
        const bad: [string, object][] = [
          ["an item of another order", one(placed.itemId)],
          ["an unknown item", one("ordli_does_not_exist")],
          ["more than was delivered", { ...ok, items: [{ id: delivered.itemId, quantity: 3 }] }],
          ["the same item twice", { ...ok, items: [...ok.items, ...ok.items] }],
          ["an unknown reason", { ...ok, reason_id: "rr_does_not_exist" }],
          ["no reason", { items: ok.items }],
          ["no items", { ...ok, items: [] }],
          ["a zero quantity", { ...ok, items: [{ id: delivered.itemId, quantity: 0 }] }],
          ["a fractional quantity", { ...ok, items: [{ id: delivered.itemId, quantity: 0.5 }] }],
          ["a note that is too long", { ...ok, note: "x".repeat(501) }],
          ["an extra field", { ...ok, refund_amount: 5000 }],
          ["a location", { ...ok, location_id: location }],
        ];
        for (const [name, body] of bad) {
          resetRateLimits(); // more tries here than one address gets in 15 minutes
          expect([name, (await ask(delivered.id, body)).status]).toEqual([name, 400]);
        }

        // Delivered eight days ago: outside the 7-day window.
        await container.resolve(Modules.FULFILLMENT).updateFulfillment(delivered.fulfillmentId, {
          delivered_at: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000),
        });
        expect(refusal(await ask(delivered.id, ok))).toEqual([
          409,
          "return_not_allowed",
          "window_closed",
        ]);
        const closed = (await api.get(path(delivered.id), opts(headers(me)))).data.return_request;
        expect(closed).toMatchObject({ eligible: false, block: "window_closed", window_days: 7 });
        expect(new Date(closed.deadline).getTime()).toBeLessThan(Date.now());
        // A longer window opens it again; no window at all means returns are not offered.
        await setWindow(30);
        expect(
          (await api.get(path(delivered.id), opts(headers(me)))).data.return_request.eligible,
        ).toBe(true);
        await setWindow(null);
        expect(refusal(await ask(delivered.id, ok))).toEqual([
          409,
          "return_not_allowed",
          "not_offered",
        ]);

        expect(await returnsOf(delivered.id)).toEqual([]);
        expect(await returnsOf(placed.id)).toEqual([]);
        expect(await auditOf("order.return_request")).toEqual([]);
      });

      it("is rate-limited: 5 requests per customer in an hour, 10 per address in 15 minutes", async () => {
        const me = await shopper();
        const other = await shopper();
        const body = { items: [{ id: "ordli_x", quantity: 1 }], reason_id: "rr_x" };
        const ask = (who: typeof me) => api.post(path("order_x"), body, opts(headers(who)));
        for (let i = 0; i < 5; i++) expect((await ask(me)).status).toBe(404);
        const sixth = await ask(me);
        expect(sixth.status).toBe(429);
        expect(sixth.headers["retry-after"]).toBeDefined();
        // Another customer from the same address still gets through, until the address's 10.
        for (let i = 0; i < 4; i++) expect((await ask(other)).status).toBe(404);
        expect((await ask(other)).status).toBe(429);
      });
    });
  },
});
