import { medusaIntegrationTestRunner, TestEventUtils } from "@medusajs/test-utils";
import { asValue } from "@medusajs/framework/awilix";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { retryFailedEmails } from "../../src/jobs/retry-failed-emails";
import { announceUnfinished } from "../../src/jobs/unfinished-orders";
import { META_GRAPH_HOST, purchaseEventId } from "../../src/lib/meta-capi";
import { giveOrderNumber, NOT_FINISHED, placedAt } from "../../src/lib/order-number";
import { announceCountedOrder, noteCounted } from "../../src/lib/payments/finish-paid-order";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { CONNECTORS } from "../../src/modules/integrations/catalog";
import { prepareValues } from "../../src/modules/integrations/service";
import { updateConnectorWorkflow } from "../../src/workflows/integrations/update-connector";
import { placeOrder } from "../helpers/checkout";
import { loadAllClients } from "../helpers/clients";
import { newCustomer } from "../helpers/customer";
import { configureEmail, mockBrevo } from "../helpers/email";
import { orderNumbers } from "../helpers/order-numbers";
import { pdfText } from "../helpers/pdf-text";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

const [client] = loadAllClients();
const STAFF = "owner@example.test";
const BUYER = "buyer@example.test";
const PHONE = "01700000000"; // the one `placeOrder` types
const PIXEL = "123456789012345";
const META_KEY = `EAAB${"t".repeat(120)}`;
const FACTS = { gateway: "bkash", reference: "R1", amount: "10.00", cart_id: null };
const SHOP = "https://www.shop.example.test";

// Every place where the number of an order leaves the backend, for an order that has none yet
// (issue 2271; docs/architecture/order-numbers.md §5.7).
medusaIntegrationTestRunner({
  env: { STOREFRONT_URL: SHOP },
  testSuite: ({ api, getContainer }) => {
    describe("an order without a number (issue 2271)", () => {
      const numbers = orderNumbers(getContainer);
      let container: MedusaContainer;
      let realSettings: unknown;
      let brevo: ReturnType<typeof mockBrevo>;
      let meta: unknown[];
      let owner: { headers: Record<string, string> };

      beforeEach(async () => {
        container = getContainer();
        resetRateLimits();
        await seedRoles(container);
        brevo = mockBrevo();
        meta = [];
        const others = jest.mocked(global.fetch).getMockImplementation()!;
        jest.spyOn(global, "fetch").mockImplementation(async (url, init) => {
          if (!String(url).startsWith(META_GRAPH_HOST)) return others(url, init);
          meta.push(...JSON.parse((init!.body as URLSearchParams).get("data")!));
          return new Response(JSON.stringify({ events_received: 1 }));
        });
        realSettings ??= container.resolve("shop_settings");
        container.register(
          "shop_settings",
          asValue({
            getSetting: async (key: string) =>
              key === "order_alerts" ? { emails: [STAFF] } : null,
          }),
        );
        await configureEmail(container);
        const { settings, secrets } = prepareValues("meta", CONNECTORS.meta!, {
          pixel_id: PIXEL,
          access_token: META_KEY,
        });
        await updateConnectorWorkflow(container).run({
          input: { slug: "meta", actor: { user_id: null, role: null }, settings, secrets },
        });
        owner = await staffUser(container, "owner");
      });
      afterEach(async () => {
        jest.restoreAllMocks();
        getContainer().register("shop_settings", asValue(realSettings));
        await numbers.asBefore();
      });

      const any = (headers: object) => ({ headers, validateStatus: () => true });
      const pdf = (path: string, headers: object) =>
        api.get(path, { ...any(headers), responseType: "arraybuffer" });
      const pg = () =>
        container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Parameters<
          typeof noteCounted
        >[0];
      const audit = async (action: string) =>
        (
          await container
            .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
            .listAuditEntries({ action })
        ).map((e) => e.after as Record<string, unknown>);
      /** Without the one a new account gets. */
      const messages = () => brevo.sent.filter((e) => e.subject !== "Confirm your email address");
      const subjects = (to: string) =>
        messages()
          .filter((e) => e.to === to)
          .map((e) => e.subject);
      const placedTime = async (id: string) =>
        placedAt(
          (
            await numbers.sql<{ created_at: Date }>(`select created_at from "order" where id = ?`, [
              id,
            ])
          )[0]!.created_at,
        );

      /** `run`, and the work of the subscribers of `event` that it starts. */
      async function andSubscribers<T>(event: string, run: () => Promise<T>) {
        const done = TestEventUtils.waitSubscribersExecution(
          event,
          container.resolve(Modules.EVENT_BUS) as never,
        );
        const result = await run();
        await done;
        return result;
      }

      /** A signed-in customer's cash order; `answer`: what the checkout said. */
      async function customerOrder() {
        const seeded = await seedStore(container, client!);
        const store = { "x-publishable-api-key": seeded.publishableKey };
        const customer = await newCustomer(api, store, BUYER);
        const { order, orderToken } = await andSubscribers("order.placed", () =>
          placeOrder(api, container, {
            option: DELIVERY_DHAKA,
            provider: COD_PROVIDER,
            email: BUYER,
            authorization: customer.headers.authorization,
          }),
        );
        const [link] = await numbers.sql<{ cart_id: string }>(
          `select cart_id from order_cart where order_id = ?`,
          [order.id],
        );
        return { id: order.id, answer: order, orderToken, customer, store, cartId: link!.cart_id };
      }

      /** What each place shows for the order now. */
      async function everywhere(o: Awaited<ReturnType<typeof customerOrder>>) {
        const mine = o.customer.headers;
        const number = (await numbers.numberOf(o.id))!;
        const get = async (path: string, headers: object = mine) =>
          (await api.get(path, { headers })).data;
        const list = await get("/store/orders");
        const detail = await get(`/store/orders/${o.id}`);
        const guest = await get(`/store/orders/${o.id}`, {
          ...o.store,
          "x-order-token": o.orderToken,
        });
        // An order inside another answer: Medusa does not let the shopper ask for it.
        for (const path of [
          "/store/customers/me?fields=id,orders.",
          `/store/carts/${o.cartId}?fields=id,order.`,
        ]) {
          expect(JSON.stringify(await get(`${path}display_id`))).not.toContain("display_id");
        }
        const again = (await api.post(`/store/carts/${o.cartId}/complete`, {}, { headers: mine }))
          .data;
        expect(JSON.stringify([list, detail, guest, again])).not.toContain('"display_id":-');
        const lookup = await api.post(
          "/store/orders/lookup",
          { display_id: String(number), phone: PHONE },
          any(o.store),
        );
        meta.length = 0;
        const relayed = await api.post(
          "/store/meta/events",
          {
            consent: "granted",
            event_name: "Purchase",
            event_id: purchaseEventId(number),
            order_id: o.id,
            event_source_url: `${SHOP}/order-confirmed`,
            user_agent: "test",
          },
          any(o.store),
        );
        expect(relayed.status).toBe(204);
        const staff = { headers: owner.headers };
        const csv = String((await api.get("/admin/order-queue/export", staff)).data);
        const file = (await api.get(`/admin/customers/${o.customer.id}/personal-data`, staff)).data;
        expect(JSON.stringify(file)).toContain(o.id);
        return {
          store: [list.orders[0], detail.order, guest.order, again.order].map(
            (order: { display_id: number | null }) => order.display_id,
          ),
          lookup: lookup.status,
          meta: meta.length,
          csv: csv.split("\r\n")[1]!.split(",")[0],
          file: /"display_id":(null|-?\d+)/.exec(JSON.stringify(file))?.[1],
          invoices: [
            (await pdf(`/store/orders/${o.id}/invoice.pdf`, mine)).status,
            (await pdf(`/admin/orders/${o.id}/invoice.pdf`, owner.headers)).status,
            (await pdf(`/admin/invoices?order_ids=${o.id}`, owner.headers)).status,
          ],
        };
      }
      const allShow = (number: number) => ({
        store: Array(4).fill(number),
        lookup: 200,
        meta: 1,
        csv: String(number),
        file: String(number),
        invoices: [200, 200, 200],
      });
      const noneShows = {
        store: Array(4).fill(null),
        lookup: 404,
        meta: 0,
        csv: "",
        file: "null",
        invoices: [409, 409, 409],
      };

      async function pack(id: string) {
        const lines = await numbers.sql<{ item_id: string }>(
          `select item_id from order_item where order_id = ?`,
          [id],
        );
        const items = lines.map((l) => ({ id: l.item_id, quantity: 1 }));
        return api.post(`/admin/orders/${id}/fulfillments`, { items }, any(owner.headers));
      }

      /** Statuses: marked as packed, marked ready for pickup, an order edit begun. */
      async function otherSteps(id: string) {
        const steps: [string, object][] = [
          [`/admin/orders/${id}/tracking`, { packed: true }],
          [`/admin/orders/${id}`, { metadata: { pickup_ready: true } }],
          ["/admin/order-edits", { order_id: id }],
        ];
        const answers = [];
        for (const [path, body] of steps) {
          const { status, data } = await api.post(path, body, any(owner.headers));
          answers.push(status === 200 ? 200 : [status, data.message]);
        }
        return answers;
      }
      const label = async (id: string) =>
        pdfText(
          Buffer.from((await pdf(`/admin/parcel-labels?order_ids=${id}`, owner.headers)).data),
        );
      const cancelAsCustomer = (o: Awaited<ReturnType<typeof customerOrder>>) =>
        api.post(`/store/orders/${o.id}/cancel`, {}, any(o.customer.headers));

      it("the switch is not made: every place shows the number, as before", async () => {
        expect(await numbers.counter()).toBeUndefined();
        const o = await customerOrder();
        const number = o.answer.display_id;
        expect(number).toBeGreaterThan(0);
        expect(await everywhere(o)).toEqual(allShow(number));
        expect(subjects(BUYER)).toEqual([expect.stringContaining(`#${number}`)]);
        expect(subjects(STAFF)).toEqual([expect.stringContaining(`#${number}`)]);
        expect((await pack(o.id)).status).toBe(200);
        expect(await label(o.id)).toContain(String(number));
        expect(await otherSteps(o.id)).toEqual([200, 200, 200]);

        const bare = await numbers.order();
        const order = await numbers.numberOf(bare);
        await noteCounted(pg(), bare, FACTS);
        await andSubscribers("order.placed", () => announceCountedOrder(container, bare));
        expect(await audit("order.late_payment_found")).toMatchObject([{ order }]);
        expect(await audit("order.finished_late")).toMatchObject([{ order }]);
      });

      it("no number yet: no place shows one and no message is sent; with the number all do", async () => {
        await numbers.on();
        const o = await customerOrder();
        expect(o.answer.display_id).toBeNull();
        expect(await numbers.numberOf(o.id)).toBeLessThan(0);
        expect(await everywhere(o)).toEqual(noneShows);
        expect(messages()).toEqual([]);

        const number = await giveOrderNumber(container, o.id);
        expect(await everywhere(o)).toEqual(allShow(number!));
        await andSubscribers("order.placed", () =>
          container.resolve(Modules.EVENT_BUS).emit({ name: "order.placed", data: { id: o.id } }),
        );
        expect(subjects(BUYER)).toEqual([expect.stringContaining(`#${number}`)]);
        expect(subjects(STAFF)).toEqual([expect.stringContaining(`#${number}`)]);
      });

      it("packing is refused; with the number it is packed", async () => {
        await numbers.on();
        const o = await customerOrder();
        const refused = await pack(o.id);
        expect(refused.status).toBe(409);
        expect(refused.data.message).toBe(NOT_FINISHED);
        expect(await numbers.sql(`select id from fulfillment`)).toEqual([]);
        await giveOrderNumber(container, o.id);
        expect((await pack(o.id)).status).toBe(200);
      });

      it("neither marked as packed or ready for pickup, nor edited; with the number it is", async () => {
        await numbers.on();
        const { id } = await customerOrder();
        expect(await otherSteps(id)).toEqual(Array(3).fill([409, NOT_FINISHED]));
        const [order] = await numbers.sql<{ metadata: object }>(
          `select metadata from "order" where id = ?`,
          [id],
        );
        expect(order!.metadata).not.toHaveProperty("pickup_ready");
        expect(order!.metadata).not.toHaveProperty("tracking");
        expect(await numbers.sql(`select id from order_change`)).toEqual([]);
        // Other metadata is saved as before.
        const other = await api.post(
          `/admin/orders/${id}`,
          { metadata: { colour: "red" } },
          any(owner.headers),
        );
        expect(other.status).toBe(200);
        await giveOrderNumber(container, id);
        expect(await otherSteps(id)).toEqual([200, 200, 200]);
      });

      it.each([
        ["cash", 200, "Order (no number yet) cancelled by the customer"],
        ["paid online", 409, "Order (no number yet): the customer asks to cancel (paid online)"],
      ])(
        "the customer cancels it (%s): staff get the email, once",
        async (how, status, subject) => {
          await numbers.on();
          const o = await customerOrder();
          if (how === "paid online") await numbers.sql(`update payment set captured_at = now()`);
          expect((await cancelAsCustomer(o)).status).toBe(status);
          expect(subjects(STAFF)).toEqual([subject]);
          expect(subjects(BUYER)).toEqual([]);
          const [email] = messages();
          expect(email!.text).toContain("No number yet");
          expect(email!.text).toContain(`Open order of ${await placedTime(o.id)}`);
          expect(email!.text).toContain(`/orders/${o.id}`);
          expect(email!.text + email!.html).not.toMatch(/#-?\d/);
          // Nothing is left that System status would count as not sent.
          const rows = await container.resolve(Modules.NOTIFICATION).listNotifications({});
          expect(rows).toMatchObject([{ template: "staff-customer-cancel", status: "success" }]);
        },
      );

      it("a batch of invoices names the order by its time; another customer still gets 404", async () => {
        await numbers.on();
        const first = await customerOrder();
        await giveOrderNumber(container, first.id);
        const { order } = await andSubscribers("order.placed", () =>
          placeOrder(api, container, { option: DELIVERY_DHAKA, provider: COD_PROVIDER }),
        );
        const batch = await pdf(`/admin/invoices?order_ids=${first.id},${order.id}`, owner.headers);
        expect(batch.status).toBe(409);
        const { message } = JSON.parse(Buffer.from(batch.data).toString());
        expect(message).toContain(`Order placed: ${await placedTime(order.id)}. /`);
        expect(message).not.toMatch(/-\d/);
        const others = `/store/orders/${order.id}/invoice.pdf`;
        expect((await pdf(others, first.customer.headers)).status).toBe(404);
      });

      it("staff cancel it: nothing is sent or queued", async () => {
        await numbers.on();
        const o = await customerOrder();
        await andSubscribers("order.canceled", () =>
          api.post(`/admin/orders/${o.id}/cancel`, {}, { headers: owner.headers }),
        );
        expect(messages()).toEqual([]);
        expect(await container.resolve(Modules.NOTIFICATION).listNotifications({})).toEqual([]);
      });

      it("an email that was queued all the same waits for the number", async () => {
        await numbers.on();
        const o = await customerOrder();
        await container
          .resolve(Modules.NOTIFICATION)
          .createNotifications({
            to: BUYER,
            channel: "email",
            template: "order-placed",
            data: { order_id: o.id, locale: "en" },
            idempotency_key: `order-placed:${o.id}`,
          })
          .catch(() => undefined); // it fails, and is kept for the retry job
        expect(messages()).toEqual([]);
        const number = await giveOrderNumber(container, o.id);
        await retryFailedEmails(container, new Date(Date.now() + 20 * 60_000));
        expect(subjects(BUYER)).toEqual([expect.stringContaining(`#${number}`)]);
      });

      it("the email about unfinished orders names it by its time and links to it", async () => {
        await numbers.on();
        const { id } = await customerOrder();
        // As a checkout that stopped before the payment record leaves it.
        await numbers.sql(
          `update order_payment_collection set deleted_at = now() where order_id = ?`,
          [id],
        );
        await announceUnfinished(container, new Date(Date.now() + 20 * 60_000));
        expect(messages()).toHaveLength(1);
        const [email] = messages();
        expect(email!.to).toBe(STAFF);
        expect(email!.text).toContain("No number yet");
        expect(email!.text).toContain(`Open order of ${await placedTime(id)}`);
        expect(email!.text).toContain(`/orders/${id}`);
        expect(email!.text + email!.html).not.toMatch(/#-\d|#null/);
      });

      it("the activity log gets no number below 0; the last entry has the real one", async () => {
        await numbers.on();
        const id = await numbers.order();
        await noteCounted(pg(), id, FACTS);
        const found = await audit("order.late_payment_found");
        expect(found).toMatchObject([{ gateway: "bkash", counted: true }]);
        expect(found[0]).not.toHaveProperty("order");

        const number = await giveOrderNumber(container, id);
        await andSubscribers("order.placed", () => announceCountedOrder(container, id));
        expect(await audit("order.finished_late")).toMatchObject([{ order: number }]);
      });
    });
  },
});
