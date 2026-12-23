import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { placeOrder } from "../helpers/checkout";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

// Location scope on reservations, fulfilments, return receives and order edits (issue 1548): a
// staff member limited to location A cannot act at location B. The location comes from the body,
// or from the database (a reservation's, a fulfilment's or a return's location; an order's sales
// channel locations and reservations). Each refusal is a 403 with an audit row; a record that
// does not exist fails closed; ids are decoded once, as the router does. The same calls at their
// own location pass the guard, and unscoped staff keep full access. Test data only.

const KEYS = [
  "orders.view",
  "orders.edit",
  "orders.fulfil",
  "stock.view",
  "stock.edit",
  "refunds.create",
];
const enc = (id: string) => id.replace("_", "%5F");

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("location scope on order and reservation writes (issue 1548)", () => {
      let own: string;
      let other: string;
      let salesChannel: string;
      let item: string;
      let owner: Awaited<ReturnType<typeof staffUser>>;
      let scoped: Awaited<ReturnType<typeof staffUser>>;
      let unscoped: Awaited<ReturnType<typeof staffUser>>;

      type Call = [string, "post" | "delete", string, object?];
      const call = (staff: { headers: object }, [, method, path, body]: Call) =>
        method === "post"
          ? api.post(path, body ?? {}, { headers: staff.headers, validateStatus: () => true })
          : api.delete(path, { headers: staff.headers, validateStatus: () => true });
      /** Status per call name, to compare in one assertion. */
      const statuses = async (staff: { headers: object }, calls: Call[]) => {
        const out: Record<string, number> = {};
        for (const c of calls) out[c[0]] = (await call(staff, c)).status;
        return out;
      };
      const each = (calls: Call[], status: number) =>
        Object.fromEntries(calls.map(([name]) => [name, status]));
      const denials = () =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "stock.location_denied" });

      /** A custom role with the order and stock keys, scoped to `location` or not. */
      let roles = 0;
      const staffAt = async (location: string | null) => {
        const container = getContainer();
        const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
        const key = `custom_orders_${++roles}`;
        const role = await rbac.createRoles({
          key,
          name: { en: key, bn: key },
          description: { en: "", bn: "" },
          base_role_key: "support_readonly",
        });
        for (const permission_key of KEYS) {
          await rbac.createRolePermissions({ role_id: role.id, permission_key });
        }
        const staff = await staffUser(container, key);
        if (location) await rbac.setUserRole(staff.user.id, key, location);
        return staff;
      };

      /** An order for two units, and its line item id. */
      const order = async () => {
        const placed = await placeOrder(api, getContainer(), {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          quantity: 2,
        });
        const { data } = await getContainer()
          .resolve(ContainerRegistrationKeys.QUERY)
          .graph({ entity: "order", fields: ["items.id"], filters: { id: placed.order.id } });
        const items = (data[0] as { items: { id: string }[] }).items;
        own = placed.seeded.locationIds[0]!;
        salesChannel = placed.seeded.salesChannelId;
        return { id: placed.order.id, item: items[0]!.id };
      };

      const fulfilmentsOf = async (orderId: string) => {
        const { data } = await getContainer()
          .resolve(ContainerRegistrationKeys.QUERY)
          .graph({
            entity: "order",
            fields: ["fulfillments.id", "fulfillments.location_id"],
            filters: { id: orderId },
          });
        const list = (data[0] as { fulfillments: { id: string; location_id: string }[] })
          .fulfillments;
        return (location: string) => list.find((f) => f.location_id === location)!.id;
      };

      beforeEach(async () => {
        const container = getContainer();
        await seedRoles(container);
        await order(); // seeds the store (and `own`)
        other = (
          await container
            .resolve(Modules.STOCK_LOCATION)
            .createStockLocations({ name: "Second warehouse" })
        ).id;

        // An inventory item stocked at both locations, for reservations.
        const [profile] = await container
          .resolve(Modules.FULFILLMENT)
          .listShippingProfiles({ type: "default" });
        await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Recorder with stock in two places",
                status: ProductStatus.PUBLISHED,
                shipping_profile_id: profile!.id,
                options: [{ title: "Default", values: ["Default"] }],
                variants: [
                  {
                    title: "Default",
                    sku: "LOC-NVR-1",
                    options: { Default: "Default" },
                    manage_inventory: true,
                    prices: [{ currency_code: "bdt", amount: 9000 }],
                  },
                ],
              },
            ],
          },
        });
        const inventory = container.resolve(Modules.INVENTORY);
        const [inv] = await inventory.listInventoryItems({ sku: "LOC-NVR-1" });
        item = inv!.id;
        await inventory.createInventoryLevels([
          { inventory_item_id: item, location_id: own, stocked_quantity: 10 },
          { inventory_item_id: item, location_id: other, stocked_quantity: 10 },
        ]);

        owner = await staffUser(container, "owner");
        scoped = await staffAt(own);
        unscoped = await staffAt(null);
      });

      it("reservations: another location is refused, their own allowed, unknown ids fail closed", async () => {
        const reserve = async (location_id: string) =>
          (
            await api.post(
              "/admin/reservations",
              { inventory_item_id: item, location_id, quantity: 1 },
              { headers: owner.headers },
            )
          ).data.reservation.id as string;
        const theirs = await reserve(other);
        const mine = await reserve(own);

        const refused: Call[] = [
          [
            "create at another location",
            "post",
            "/admin/reservations",
            { inventory_item_id: item, location_id: other, quantity: 1 },
          ],
          ["create without a location", "post", "/admin/reservations", { inventory_item_id: item }],
          ["update another's", "post", `/admin/reservations/${theirs}`, { quantity: 2 }],
          [
            "move their own to another location",
            "post",
            `/admin/reservations/${mine}`,
            { location_id: other },
          ],
          ["delete another's", "delete", `/admin/reservations/${theirs}`],
          ["delete another's, id percent-encoded", "delete", `/admin/reservations/${enc(theirs)}`],
          ["delete an unknown id", "delete", "/admin/reservations/resitem_does_not_exist"],
        ];
        expect(await statuses(scoped, refused)).toEqual(each(refused, 403));
        expect(await denials()).toHaveLength(refused.length);
        const paths = (await denials()).map((e) => (e.after as { path?: string }).path);
        expect(paths).toContain(`/admin/reservations/${enc(theirs)}`);

        const reservations = getContainer().resolve(Modules.INVENTORY);
        const [still] = await reservations.listReservationItems({ id: [theirs] });
        expect(Number(still!.quantity)).toBe(1);

        const allowed: Call[] = [
          [
            "create at their own",
            "post",
            "/admin/reservations",
            { inventory_item_id: item, location_id: own, quantity: 1 },
          ],
          ["update their own", "post", `/admin/reservations/${mine}`, { quantity: 2 }],
          ["delete their own", "delete", `/admin/reservations/${mine}`],
        ];
        expect(await statuses(scoped, allowed)).toEqual(each(allowed, 200));
        expect(await denials()).toHaveLength(refused.length);

        // Unscoped: every location; an unknown id gets Medusa's own answer, not a refusal.
        expect(
          await statuses(unscoped, [
            ["update another's", "post", `/admin/reservations/${theirs}`, { quantity: 3 }],
            ["delete another's", "delete", `/admin/reservations/${enc(theirs)}`],
          ]),
        ).toEqual({ "update another's": 200, "delete another's": 200 });
        const unknown = await call(unscoped, [
          "",
          "delete",
          "/admin/reservations/resitem_does_not_exist",
        ]);
        expect(unknown.status).not.toBe(403);
        expect(await denials()).toHaveLength(refused.length);
      });

      it("fulfilments: another location is refused, their own allowed, unknown ids fail closed", async () => {
        const o = await order();
        const one = [{ id: o.item, quantity: 1 }];
        expect(
          (
            await api.post(
              `/admin/orders/${o.id}/fulfillments`,
              { items: one, location_id: other },
              { headers: owner.headers },
            )
          ).status,
        ).toBe(200);
        const path = `/admin/orders/${o.id}/fulfillments`;
        const theirs = (await fulfilmentsOf(o.id))(other);

        const refused: Call[] = [
          ["fulfil from another location", "post", path, { items: one, location_id: other }],
          ["fulfil without a location (Medusa picks one)", "post", path, { items: one }],
          ["ship another's", "post", `${path}/${theirs}/shipments`, { items: one }],
          ["mark another's delivered", "post", `${path}/${theirs}/mark-as-delivered`],
          ["cancel another's", "post", `${path}/${theirs}/cancel`],
          ["cancel another's, id percent-encoded", "post", `${path}/${enc(theirs)}/cancel`],
          ["book a courier for another's", "post", `${path}/${theirs}/courier-booking`, {}],
          ["cancel an unknown fulfilment", "post", `${path}/ful_does_not_exist/cancel`],
          [
            "create a bare fulfilment at another location",
            "post",
            "/admin/fulfillments",
            { location_id: other },
          ],
          ["cancel another's (fulfilments route)", "post", `/admin/fulfillments/${theirs}/cancel`],
          [
            "ship another's (fulfilments route)",
            "post",
            `/admin/fulfillments/${enc(theirs)}/shipment`,
            { labels: [] },
          ],
          ["cancel an unknown id (fulfilments route)", "post", "/admin/fulfillments/x/cancel"],
        ];
        expect(await statuses(scoped, refused)).toEqual(each(refused, 403));
        expect(await denials()).toHaveLength(refused.length);
        const [kept] = await getContainer()
          .resolve(Modules.FULFILLMENT)
          .listFulfillments({ id: [theirs] });
        expect(kept!.canceled_at).toBeNull();

        // Their own location: fulfil, ship, deliver.
        expect(
          (await call(scoped, ["", "post", path, { items: one, location_id: own }])).status,
        ).toBe(200);
        const mine = (await fulfilmentsOf(o.id))(own);
        const allowed: Call[] = [
          [
            "ship their own",
            "post",
            `${path}/${mine}/shipments`,
            {
              items: one,
              labels: [{ tracking_number: "T10001", tracking_url: "", label_url: "" }],
              additional_data: { courier: "pathao" },
            },
          ],
          ["mark their own delivered", "post", `${path}/${enc(mine)}/mark-as-delivered`],
        ];
        expect(await statuses(scoped, allowed)).toEqual(each(allowed, 200));
        expect(await denials()).toHaveLength(refused.length);

        // Unscoped: another location's fulfilment can be cancelled.
        expect((await call(unscoped, ["", "post", `${path}/${theirs}/cancel`])).status).toBe(200);
        expect(await denials()).toHaveLength(refused.length);
      });

      it("returns, claims and exchanges: receiving and naming another location is refused", async () => {
        const forReturn = await order();
        const returnAt = async (orderId: string, location_id: string) =>
          (
            await api.post(
              "/admin/returns",
              { order_id: orderId, location_id },
              { headers: owner.headers },
            )
          ).data.return.id as string;
        const theirs = await returnAt(forReturn.id, other);
        const forClaim = await order();
        const claim = (
          await api.post(
            "/admin/claims",
            { order_id: forClaim.id, type: "refund" },
            { headers: owner.headers },
          )
        ).data.claim.id as string;
        const forExchange = await order();
        const exchange = (
          await api.post(
            "/admin/exchanges",
            { order_id: forExchange.id },
            { headers: owner.headers },
          )
        ).data.exchange.id as string;
        const one = [{ id: forReturn.item, quantity: 1 }];

        const refused: Call[] = [
          ["start receiving another's", "post", `/admin/returns/${theirs}/receive`],
          ["receive items", "post", `/admin/returns/${theirs}/receive-items`, { items: one }],
          ["dismiss items", "post", `/admin/returns/${theirs}/dismiss-items`, { items: one }],
          ["confirm the receive", "post", `/admin/returns/${enc(theirs)}/receive/confirm`],
          ["cancel the receive", "delete", `/admin/returns/${theirs}/receive`],
          ["move it to their own", "post", `/admin/returns/${theirs}`, { location_id: own }],
          [
            "a new return at another location",
            "post",
            "/admin/returns",
            { order_id: forClaim.id, location_id: other },
          ],
          ["receive an unknown return", "post", "/admin/returns/return_does_not_exist/receive"],
          [
            "claim: return items to another location",
            "post",
            `/admin/claims/${claim}/inbound/items`,
            { location_id: other, items: [] },
          ],
          [
            "exchange: return items to another location",
            "post",
            `/admin/exchanges/${exchange}/inbound/items`,
            { location_id: other, items: [] },
          ],
          ["confirm an unknown claim", "post", "/admin/claims/claim_does_not_exist/request"],
          ["confirm an unknown exchange", "post", "/admin/exchanges/x/request"],
        ];
        expect(await statuses(scoped, refused)).toEqual(each(refused, 403));
        expect(await denials()).toHaveLength(refused.length);
        const [kept] = await getContainer()
          .resolve(Modules.ORDER)
          .listReturns({ id: [theirs] });
        expect(kept!.location_id).toBe(other);

        // Their own location passes the guard (Medusa then answers for the return's state).
        const mine = await returnAt((await order()).id, own);
        for (const c of [
          ["", "post", `/admin/returns/${mine}/receive`],
          ["", "post", `/admin/returns/${mine}`, { location_id: own }],
          ["", "post", `/admin/claims/${claim}/inbound/items`, { location_id: own, items: [] }],
        ] as Call[]) {
          expect([c[2], (await call(scoped, c)).status]).not.toEqual([c[2], 403]);
        }
        // Unscoped: another location's return too.
        expect(
          (await call(unscoped, ["", "post", `/admin/returns/${theirs}/receive`])).status,
        ).not.toBe(403);
        expect(await denials()).toHaveLength(refused.length);
      });

      it("order edits, claims and exchanges: confirming is refused once the order's channel has another location", async () => {
        const o = await order();
        await api.post("/admin/order-edits", { order_id: o.id }, { headers: owner.headers });
        await api.post(`/admin/order-edits/${o.id}/request`, {}, { headers: owner.headers });
        const forClaim = await order();
        const claim = (
          await api.post(
            "/admin/claims",
            { order_id: forClaim.id, type: "refund" },
            { headers: owner.headers },
          )
        ).data.claim.id as string;
        const forExchange = await order();
        const exchange = (
          await api.post(
            "/admin/exchanges",
            { order_id: forExchange.id },
            { headers: owner.headers },
          )
        ).data.exchange.id as string;

        const confirms: Call[] = [
          ["confirm the order edit", "post", `/admin/order-edits/${o.id}/confirm`],
          ["confirm the claim", "post", `/admin/claims/${enc(claim)}/request`],
          ["confirm the exchange", "post", `/admin/exchanges/${exchange}/request`],
        ];
        const unknownEdit: Call = [
          "confirm an edit of an unknown order",
          "post",
          "/admin/order-edits/order_does_not_exist/confirm",
        ];

        // A second location joins the order's sales channel: Medusa may reserve there.
        await getContainer()
          .resolve(ContainerRegistrationKeys.LINK)
          .create({
            [Modules.SALES_CHANNEL]: { sales_channel_id: salesChannel },
            [Modules.STOCK_LOCATION]: { stock_location_id: other },
          });
        expect(await statuses(scoped, [...confirms, unknownEdit])).toEqual(
          each([...confirms, unknownEdit], 403),
        );
        expect(await denials()).toHaveLength(confirms.length + 1);
        // Unscoped staff are not limited (Medusa answers for each change's own state).
        for (const c of confirms) {
          expect([c[0], (await call(unscoped, c)).status]).not.toEqual([c[0], 403]);
        }
        expect(await denials()).toHaveLength(confirms.length + 1);
      });

      it("order edits: confirming is allowed while the order's channel has their location only", async () => {
        const o = await order();
        await api.post("/admin/order-edits", { order_id: o.id }, { headers: owner.headers });
        await api.post(`/admin/order-edits/${o.id}/request`, {}, { headers: owner.headers });
        expect(
          (await call(scoped, ["", "post", `/admin/order-edits/${enc(o.id)}/confirm`])).status,
        ).toBe(200);
        expect(await denials()).toHaveLength(0);
      });
    });
  },
});
