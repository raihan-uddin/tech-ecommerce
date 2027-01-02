import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { asValue } from "@medusajs/framework/awilix";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { cashToRecord, type Fulfillment, type Payment } from "../../src/admin/lib/orders";
import { BREVO_API } from "../../src/lib/email/brevo";
import {
  COURIER_NAME_ADDRESS,
  PARCEL_LINK_REFUSED,
  PARCEL_NUMBER_ADDRESS,
} from "../../src/lib/parcel-link-text";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import {
  COD_PROVIDER,
  DELIVERY_DHAKA,
  SHOWROOM_PROVIDER,
  STORE_PICKUP,
} from "../../src/lib/seed-store";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { CONNECTORS } from "../../src/modules/integrations/catalog";
import { prepareValues } from "../../src/modules/integrations/service";
import { updateConnectorWorkflow } from "../../src/workflows/integrations/update-connector";
import { placeOrder } from "../helpers/checkout";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

// Brevo is mocked; test data only. The Pathao URL template is a test value from settings.
const realFetch = global.fetch;
let sent: { to: string; subject: string; text: string }[] = [];
const TEMPLATE = "https://track.example.test/pathao?id={tracking_number}";
const TYPED = "https://track.example.test/my-parcel/PA1234";

async function configureEmail(container: MedusaContainer) {
  const { settings, secrets } = prepareValues("email", CONNECTORS.email!, {
    provider: "brevo",
    mode: "sandbox",
    api_key: "test-api-key-0000000000000000-ABCD",
    from_email: "orders@example.test",
    from_name: "Test Shop",
  });
  await updateConnectorWorkflow(container).run({
    input: { slug: "email", actor: { user_id: null, role: null }, settings, secrets },
  });
}

async function waitFor<T>(fn: () => T | Promise<T>, timeoutMs = 8000): Promise<T> {
  for (const end = Date.now() + timeoutMs; Date.now() < end;) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  return fn();
}

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("manual courier booking (#624)", () => {
      const opts = (headers: object) => ({ headers, validateStatus: () => true });

      // Customers sign in with phonepass only (#213): one new number per customer.
      let phoneSeq = 0;
      async function customerToken() {
        const { data: reg } = await api.post("/auth/customer/phonepass/register", {
          phone: `0171${String(1000000 + ++phoneSeq)}`,
          password: "test-password-1",
        });
        return reg.token as string;
      }

      async function signedInCustomer(pk: string, email: string) {
        const token = await customerToken();
        await api.post(
          "/store/customers",
          { email },
          { headers: { authorization: `Bearer ${token}`, "x-publishable-api-key": pk } },
        );
        const { data } = await api.post("/auth/customer/phonepass", {
          identifier: email,
          password: "test-password-1",
        });
        return `Bearer ${data.token as string}`;
      }

      beforeEach(async () => {
        sent = [];
        const container = getContainer();
        await seedRoles(container);
        await configureEmail(container);
        container.register(
          "shop_settings",
          asValue({
            getSetting: async (key: string) =>
              key === "couriers" ? { tracking_url_templates: { pathao: TEMPLATE } } : null,
          }),
        );
        jest.spyOn(global, "fetch").mockImplementation(async (url, init) => {
          if (!String(url).startsWith(BREVO_API)) return realFetch(url, init);
          const body = JSON.parse(String(init!.body));
          sent.push({ to: body.to[0].email, subject: body.subject, text: body.textContent });
          return new Response(JSON.stringify({ messageId: `<m${sent.length}@test>` }), {
            status: 201,
          });
        });
      });
      afterEach(() => jest.restoreAllMocks());

      it("staff ship with Pathao + tracking number → shipped email with link; customer tracks own order only", async () => {
        const container = getContainer();
        // A first order seeds the store and gives us the publishable key.
        const first = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const pk = first.seeded.publishableKey;
        const customer = await signedInCustomer(pk, "buyer@example.test");
        const { order } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          authorization: customer,
        });
        const track = (auth?: string) =>
          api.get(
            `/store/orders/${order.id}/tracking`,
            opts({ "x-publishable-api-key": pk, ...(auth && { authorization: auth }) }),
          );
        expect((await track(customer)).data.order).toMatchObject({
          status: "placed",
          fulfilment: "delivery",
          shipments: [],
        });

        const { data: items } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "order",
          fields: ["items.id", "items.quantity"],
          filters: { id: order.id },
        });
        const lines = (
          items[0] as unknown as { items: { id: string; quantity: number }[] }
        ).items.map((i) => ({ id: i.id, quantity: Number(i.quantity) }));

        // Sales/Showroom may not fulfil; Order manager may.
        const sales = await staffUser(container, "sales_showroom");
        const manager = await staffUser(container, "order_manager");
        const fulfil = (headers: object) =>
          api.post(`/admin/orders/${order.id}/fulfillments`, { items: lines }, opts(headers));
        expect((await fulfil(sales.headers)).status).toBe(403);
        const created = await fulfil(manager.headers);
        expect(created.status).toBe(200);
        const { data: withF } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "order",
          fields: ["fulfillments.id"],
          filters: { id: order.id },
        });
        const fulfillmentId = (withF[0] as unknown as { fulfillments: { id: string }[] })
          .fulfillments[0]!.id;

        const ship = (labels: object[]) =>
          api.post(
            `/admin/orders/${order.id}/fulfillments/${fulfillmentId}/shipments`,
            { items: lines, labels },
            opts(manager.headers),
          );
        const missing = await ship([{ tracking_number: " ", tracking_url: "", label_url: "" }]);
        expect(missing.status).toBe(400);
        expect(missing.data.message).toMatch(/tracking number/);
        expect((await ship([])).status).toBe(400);
        // Issue 1619: at least 6 characters, so a placeholder cannot stand for many parcels.
        for (const tracking_number of ["-", "NA", " PA123 "]) {
          const short = await ship([{ tracking_number, tracking_url: "", label_url: "" }]);
          expect(short.status).toBe(400);
          expect(short.data.message).toMatch(/at least 6 characters/);
        }
        // Issue 1710: only what the guest lookup can find.
        for (const tracking_number of ["PA 1234", "PA12\u200b34", "পিএ১২৩৪", "x".repeat(65)]) {
          const odd = await ship([{ tracking_number, tracking_url: "", label_url: "" }]);
          expect(odd.status).toBe(400);
          expect(odd.data.message).toMatch(/no spaces/);
        }
        // Only the website of a courier whose link is saved, for the Owner too; and no address in
        // the number or the courier's name.
        const owner = await staffUser(container, "owner");
        const label = { tracking_number: "PA1234", tracking_url: "", label_url: "" };
        for (const headers of [manager.headers, owner.headers]) {
          for (const [change, courier, message] of [
            [{ tracking_url: "https://other.example.test/1" }, "pathao", PARCEL_LINK_REFUSED],
            [{ tracking_url: "https://go.track.example.test/1" }, "pathao", PARCEL_LINK_REFUSED],
            [{ tracking_url: "http://track.example.test/1" }, "pathao", PARCEL_LINK_REFUSED],
            [{ label_url: "https://other.example.test/1" }, "Other van", PARCEL_LINK_REFUSED],
            [{ tracking_number: "other.test/PA1234" }, "pathao", PARCEL_NUMBER_ADDRESS],
            [{}, "www.other.test", COURIER_NAME_ADDRESS],
          ] as const) {
            const res = await api.post(
              `/admin/orders/${order.id}/fulfillments/${fulfillmentId}/shipments`,
              {
                items: lines,
                labels: [{ ...label, ...change }],
                additional_data: { courier },
              },
              opts(headers),
            );
            expect([res.status, res.data.message]).toEqual([400, message]);
          }
        }
        // Core's own fulfillment routes refuse such links themselves since Medusa 2.23 (`safeHttpUrl`);
        // kept as a guard for upgrades (security review L1).
        const coreShipment = await api.post(
          `/admin/fulfillments/${fulfillmentId}/shipment`,
          {
            labels: [
              { tracking_number: "PA1", tracking_url: "javascript:alert(1)", label_url: "" },
            ],
          },
          opts(manager.headers),
        );
        expect(coreShipment.status).toBe(400);
        expect(coreShipment.data.message).toMatch(/http/);
        const [{ location_id, provider_id }] = (await container
          .resolve(Modules.FULFILLMENT)
          .listFulfillments({ id: fulfillmentId }, { select: ["location_id", "provider_id"] })) as {
          location_id: string;
          provider_id: string;
        }[];
        const coreCreate = await api.post(
          "/admin/fulfillments",
          {
            location_id,
            provider_id,
            order_id: order.id,
            delivery_address: {},
            items: [{ title: "Camera", sku: "X", quantity: 1, barcode: "" }],
            labels: [
              { tracking_number: "PA2", tracking_url: "", label_url: "javascript:alert(1)" },
            ],
            data: null,
            metadata: null,
          },
          opts(manager.headers),
        );
        expect(coreCreate.status).toBe(400);
        const { data: stillOne } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "fulfillment",
          fields: ["id"],
          filters: { location_id },
        });
        expect(stillOne).toHaveLength(1);

        // The same number rule for labels made there (issue 1710).
        const coreLabel = (tracking_number: string) =>
          api.post(
            "/admin/fulfillments",
            {
              location_id,
              provider_id,
              order_id: order.id,
              delivery_address: {},
              items: [{ title: "Camera", sku: "X", quantity: 1, barcode: "" }],
              labels: [{ tracking_number, tracking_url: "", label_url: "" }],
              data: null,
              metadata: null,
            },
            opts(manager.headers),
          );
        for (const [number, text] of [
          ["PA2", /at least 6 characters/],
          ["PA 1234", /no spaces/],
        ] as const) {
          const odd = await coreLabel(number);
          expect(odd.status).toBe(400);
          expect(odd.data.message).toMatch(text);
        }
        const elsewhere = await api.post(
          "/admin/fulfillments",
          {
            location_id,
            provider_id,
            order_id: order.id,
            delivery_address: {},
            items: [{ title: "Camera", sku: "X", quantity: 1, barcode: "" }],
            labels: [{ ...label, tracking_url: "https://other.example.test/1" }],
            data: null,
            metadata: null,
          },
          opts(manager.headers),
        );
        expect([elsewhere.status, elsewhere.data.message]).toEqual([400, PARCEL_LINK_REFUSED]);
        const labelled = await coreLabel(" CORE1234 ");
        expect(labelled.status).toBe(200);
        const [{ labels }] = (await container
          .resolve(Modules.FULFILLMENT)
          .listFulfillments(
            { id: labelled.data.fulfillment.id },
            { relations: ["labels"] },
          )) as unknown as { labels: { tracking_number: string }[] }[];
        expect(labels.map((l) => l.tracking_number)).toEqual(["CORE1234"]);

        const shipped = await api.post(
          `/admin/orders/${order.id}/fulfillments/${fulfillmentId}/shipments`,
          {
            items: lines,
            // Saved without the spaces at the ends (issue 1710): the answers below are exact.
            // A typed link of that courier is used instead of its saved one.
            labels: [{ ...label, tracking_number: " PA1234 ", tracking_url: ` ${TYPED} ` }],
            // The admin sends the courier here; backend's shipment hook stores it on the fulfilment.
            additional_data: { courier: "pathao" },
          },
          opts(manager.headers),
        );
        expect(shipped.status).toBe(200);

        const email = await waitFor(() => sent.find((s) => s.subject.includes("on its way")));
        expect(email!.to).toBe("shopper@example.test"); // the checkout email
        expect(email!.text).toContain("Courier: Pathao");
        expect(email!.text).toContain("Tracking number: PA1234");
        expect(email!.text).toContain(TYPED);
        // The notification row keeps ids only; courier and tracking are read at send time.
        const [row] = await container
          .resolve(Modules.NOTIFICATION)
          .listNotifications({ template: "order-shipped" });
        expect(row!.data).toEqual({
          order_id: order.id,
          locale: "en",
          fulfillment_id: fulfillmentId,
        });

        expect((await track(customer)).data.order).toMatchObject({
          status: "shipped",
          shipments: [
            {
              courier: "Pathao",
              tracking_number: "PA1234",
              tracking_url: TYPED,
            },
          ],
        });
        // Not signed in → 401; another customer → 404 (the order's existence is not revealed).
        expect((await track()).status).toBe(401);
        const other = await signedInCustomer(pk, "other@example.test");
        expect((await track(other)).status).toBe(404);
      });

      it("own delivery (#483): no number; the customer never reads who carries it", async () => {
        const container = getContainer();
        const first = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const pk = first.seeded.publishableKey;
        const customer = await signedInCustomer(pk, "own@example.test");
        const { order } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          authorization: customer,
        });
        const query = container.resolve(ContainerRegistrationKeys.QUERY);
        const read = async () =>
          (
            await query.graph({
              entity: "order",
              fields: ["items.id", "items.quantity", "fulfillments.id", "fulfillments.metadata"],
              filters: { id: order.id },
            })
          ).data[0] as unknown as {
            items: { id: string; quantity: number }[];
            fulfillments: { id: string; metadata: Record<string, unknown> }[];
          };
        const items = (await read()).items.map((i) => ({ id: i.id, quantity: Number(i.quantity) }));
        const manager = await staffUser(container, "order_manager");
        const post = (path: string, body: object) =>
          api.post(`/admin/orders/${order.id}/${path}`, body, opts(manager.headers));
        // Only marking it shipped says who brings it: not whoever creates the parcel.
        const metadata = { courier: "own_delivery", carried_by: "x".repeat(5000) };
        expect((await post("fulfillments", { items, metadata })).status).toBe(200);
        const parcel = (await read()).fulfillments[0]!.id;
        expect(Object.keys((await read()).fulfillments[0]!.metadata ?? {})).toEqual([]);
        const ship = (labels: object[], additional_data: object) =>
          post(`fulfillments/${parcel}/shipments`, { items, labels, additional_data });

        const label = { tracking_number: "PA1234", tracking_url: "", label_url: "" };
        const numbered = await ship([label], { courier: "own_delivery" });
        expect(numbered.status).toBe(400);
        expect(numbered.data.message).toMatch(/no tracking number/);
        // A courier still needs its number.
        expect((await ship([], { courier: "pathao" })).status).toBe(400);
        const tooLong = { courier: "own_delivery", carried_by: "x".repeat(61) };
        expect((await ship([], tooLong)).status).toBe(400);

        const carried = { courier: "own_delivery", carried_by: " Test Carrier " };
        expect((await ship([], carried)).status).toBe(200);
        const saved = (await read()).fulfillments[0]!.metadata;
        expect(saved).toMatchObject({ courier: "own_delivery", carried_by: "Test Carrier" });
        expect(saved.cod_amount).toBeGreaterThan(0); // the cash our own people collect

        const email = await waitFor(() => sent.find((s) => s.subject.includes("on its way")));
        expect(email!.text).toContain("Our own team");
        expect(email!.text).not.toMatch(/Test Carrier|Tracking number:|Courier/);

        const auth = opts({ "x-publishable-api-key": pk, authorization: customer });
        const tracked = await api.get(`/store/orders/${order.id}/tracking`, auth);
        expect(tracked.data.order).toMatchObject({
          status: "shipped",
          shipments: [{ own_delivery: true, tracking_number: null, tracking_url: null }],
        });
        const raw = await api.get(`/store/orders/${order.id}?fields=id,*fulfillments`, auth);
        expect(raw.status).toBe(200);
        expect(JSON.stringify([tracked.data, raw.data])).not.toMatch(/carried_by|Test Carrier/);
      });

      it("GET /admin/delivery-people: names of active staff only, for orders.fulfil", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "order_manager");
        const sales = await staffUser(container, "sales_showroom");
        const off = await staffUser(container, "warehouse_stock");
        const users = container.resolve(Modules.USER);
        await users.updateUsers([
          { id: manager.user.id, first_name: "Test", last_name: "Packer" },
          { id: off.user.id, first_name: "Test", last_name: "Left" },
        ]);
        await container
          .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
          .setUserDisabled(off.user.id, true);
        const res = await api.get("/admin/delivery-people", opts(manager.headers));
        expect(res.status).toBe(200);
        expect(Object.keys(res.data)).toEqual(["names"]);
        expect(res.data.names).toContain("Test Packer");
        expect(res.data.names).not.toContain("Test Left");
        expect(JSON.stringify(res.data)).not.toContain("@");
        expect((await api.get("/admin/delivery-people", opts(sales.headers))).status).toBe(403);
      });

      // COD after delivery (#801) and pay at showroom after pickup (#823): the same reminder.
      it.each([
        ["COD cash: a delivered order", DELIVERY_DHAKA, COD_PROVIDER],
        ["showroom payment: a collected pickup order", STORE_PICKUP, SHOWROOM_PROVIDER],
      ])(
        "%s lists its uncaptured payment; payments.mark_paid records it",
        async (_name, option, provider) => {
          const container = getContainer();
          const { order } = await placeOrder(api, container, { option, provider });
          const manager = await staffUser(container, "manager");
          // The fields the order helper asks for.
          const helper = async () =>
            (
              await api.get(
                `/admin/orders/${order.id}?fields=id,*fulfillments,*payment_collections.payment_sessions,*payment_collections.payments`,
                opts(manager.headers),
              )
            ).data.order as {
              payment_status: string;
              fulfillments: Fulfillment[];
              payment_collections: { payments?: Payment[] }[];
            };
          const due = (o: Awaited<ReturnType<typeof helper>>) =>
            cashToRecord(
              o.fulfillments,
              o.payment_collections.flatMap((c) => c.payments ?? []),
            );
          expect(due(await helper())).toEqual([]); // nothing to record before delivery

          const { data: rows } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
            entity: "order",
            fields: ["items.id", "items.quantity"],
            filters: { id: order.id },
          });
          const items = (
            rows[0] as unknown as { items: { id: string; quantity: number }[] }
          ).items.map((i) => ({ id: i.id, quantity: Number(i.quantity) }));
          expect(
            (
              await api.post(
                `/admin/orders/${order.id}/fulfillments`,
                { items },
                opts(manager.headers),
              )
            ).status,
          ).toBe(200);
          const fulfillmentId = (await helper()).fulfillments[0]!.id;
          expect(
            (
              await api.post(
                `/admin/orders/${order.id}/fulfillments/${fulfillmentId}/mark-as-delivered`,
                {},
                opts(manager.headers),
              )
            ).status,
          ).toBe(200);

          const delivered = await helper();
          expect(delivered.payment_status).toBe("authorized");
          const [payment] = due(delivered);
          const [open, ...others] = delivered.payment_collections.flatMap((c) => c.payments ?? []);
          expect(others).toEqual([]);
          expect(open).toMatchObject({ captured_at: null });
          expect(payment).toEqual({ id: open!.id, amount: open!.amount }); // all of it, nothing taken yet

          // The Order manager edits orders but may not record money (payments.mark_paid).
          const orders = await staffUser(container, "order_manager");
          expect(
            (await api.post(`/admin/payments/${payment!.id}/capture`, {}, opts(orders.headers)))
              .status,
          ).toBe(403);
          expect(
            (await api.post(`/admin/payments/${payment!.id}/capture`, {}, opts(manager.headers)))
              .status,
          ).toBe(200);
          const paid = await helper();
          expect(paid.payment_status).toBe("captured");
          expect(due(paid)).toEqual([]);
          // Manager, Accounts and Owner hold payments.mark_paid; the capture is in the audit log.
          const owner = await staffUser(container, "owner");
          const logged = await waitFor(async () => {
            const res = await api.get(
              `/admin/audit?entity_type=payment&entity_id=${payment!.id}`,
              opts(owner.headers),
            );
            return res.status === 200 && JSON.stringify(res.data).includes(manager.user.id);
          });
          expect(logged).toBe(true);
        },
      );

      it("GET /admin/couriers: shared slugs + Other, for orders.view or settings.view", async () => {
        const container = getContainer();
        const accounts = await staffUser(container, "accounts"); // settings.view
        const writer = await staffUser(container, "writer"); // neither
        const res = await api.get("/admin/couriers", opts(accounts.headers));
        expect(res.status).toBe(200);
        expect(res.data.couriers.map((c: { code: string }) => c.code)).toEqual([
          "pathao",
          "steadfast",
          "redx",
          "paperfly",
          "ecourier",
          "sundarban",
          "own_delivery",
          "other",
        ]);
        expect(res.data.couriers[0]).toEqual({
          code: "pathao",
          name: "Pathao",
          tracking_url_template: TEMPLATE,
          api: false, // no courier API is switched on
        });
        expect((await api.get("/admin/couriers", opts(writer.headers))).status).toBe(403);
      });

      it("order list: a guest without email shows name and phone; no orders.view → 403", async () => {
        const container = getContainer();
        const { order: guest } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          email: null,
        });
        const { order: withEmail } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const manager = await staffUser(container, "order_manager");
        const writer = await staffUser(container, "writer");
        // The fields Medusa's order list asks for.
        const list = (headers: object) =>
          api.get("/admin/orders?fields=id,email,*customer,*shipping_address", opts(headers));
        const res = await list(manager.headers);
        expect(res.status).toBe(200);
        type Row = { id: string; email: string | null; customer: Record<string, unknown> | null };
        const row = (id: string) => (res.data.orders as Row[]).find((o) => o.id === id)!;
        expect(row(guest.id).email).toBeNull();
        expect(row(guest.id).customer).toEqual({
          id: null,
          has_account: false,
          email: null,
          first_name: "Test",
          last_name: "Shopper · 01700000000",
          phone: "01700000000",
        });
        expect(row(withEmail.id).customer).toMatchObject({ email: "shopper@example.test" });
        expect(row(withEmail.id).customer!.id).toEqual(expect.any(String));
        expect((await list(writer.headers)).status).toBe(403);
      });

      it("pickup order: ready → one email and status; picked up → delivered with its time", async () => {
        const container = getContainer();
        const first = await placeOrder(api, container, {
          option: STORE_PICKUP,
          provider: SHOWROOM_PROVIDER,
        });
        const customer = await signedInCustomer(first.seeded.publishableKey, "pick@example.test");
        const { order } = await placeOrder(api, container, {
          option: STORE_PICKUP,
          provider: SHOWROOM_PROVIDER,
          authorization: customer,
        });
        const manager = await staffUser(container, "order_manager");
        const mark = () =>
          api.post(
            `/admin/orders/${order.id}`,
            { metadata: { pickup_ready: true } },
            opts(manager.headers),
          );
        expect((await mark()).status).toBe(200);
        const ready = await waitFor(() => sent.find((s) => s.subject.includes("ready for pickup")));
        expect(ready!.subject).toBe(`Order #${order.display_id} is ready for pickup`);

        await mark(); // saving again sends nothing new
        await new Promise((r) => setTimeout(r, 1000));
        expect(sent.filter((s) => s.subject.includes("ready for pickup"))).toHaveLength(1);

        const track = () =>
          api.get(
            `/store/orders/${order.id}/tracking`,
            opts({ "x-publishable-api-key": first.seeded.publishableKey, authorization: customer }),
          );
        expect((await track()).data.order).toMatchObject({
          status: "ready_for_pickup",
          fulfilment: "pickup",
          delivered_at: null,
        });

        // The Order manager hands the order over (#796): a pickup is delivered, never shipped.
        const query = container.resolve(ContainerRegistrationKeys.QUERY);
        const { data: rows } = await query.graph({
          entity: "order",
          fields: ["items.id", "items.quantity"],
          filters: { id: order.id },
        });
        const items = (
          rows[0] as unknown as { items: { id: string; quantity: number }[] }
        ).items.map((i) => ({ id: i.id, quantity: Number(i.quantity) }));
        const fulfilled = await api.post(
          `/admin/orders/${order.id}/fulfillments`,
          { items },
          opts(manager.headers),
        );
        expect(fulfilled.status).toBe(200);
        const { data: withF } = await query.graph({
          entity: "order",
          fields: ["fulfillments.id"],
          filters: { id: order.id },
        });
        const fulfillmentId = (withF[0] as unknown as { fulfillments: { id: string }[] })
          .fulfillments[0]!.id;
        expect((await track()).data.order.status).toBe("ready_for_pickup");

        const pickedUp = await api.post(
          `/admin/orders/${order.id}/fulfillments/${fulfillmentId}/mark-as-delivered`,
          {},
          opts(manager.headers),
        );
        expect(pickedUp.status).toBe(200);
        const collected = (await track()).data.order;
        expect(collected).toMatchObject({
          status: "delivered",
          fulfilment: "pickup",
          shipments: [],
        });
        expect(new Date(collected.delivered_at).getTime()).toBeGreaterThan(0);
      });
    });
  },
});
