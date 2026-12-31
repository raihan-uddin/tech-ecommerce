import { randomUUID } from "node:crypto";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { BREVO_API } from "../../src/lib/email/brevo";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA } from "../../src/lib/seed-store";
import { CONNECTORS } from "../../src/modules/integrations/catalog";
import { prepareValues } from "../../src/modules/integrations/service";
import { updateConnectorWorkflow } from "../../src/workflows/integrations/update-connector";
import { placeOrder } from "../helpers/checkout";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

// The email about an order edit and the "notify customer" switch (issue 2089). Brevo is a fake on
// `fetch`: no email leaves the test. Orders are n × 5,000 + 80 delivery taka. Test data only.
const realFetch = global.fetch;
let sent: { to: string; subject: string; text: string }[] = [];
const brevo: typeof fetch = async (url, init) => {
  if (!String(url).startsWith(BREVO_API)) return realFetch(url, init);
  const body = JSON.parse(String(init!.body));
  sent.push({ to: body.to[0].email, subject: body.subject, text: body.textContent });
  return new Response(JSON.stringify({ messageId: `<m${sent.length}@test>` }), { status: 201 });
};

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

async function waitFor<T>(fn: () => T, timeoutMs = 8000): Promise<T> {
  for (const end = Date.now() + timeoutMs; Date.now() < end;) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  return fn();
}
/** Long enough for a subscriber to have sent an email that must not be sent. */
const settle = () => new Promise((r) => setTimeout(r, 1500));

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("order edit email (issue 2089)", () => {
      let owner: Awaited<ReturnType<typeof staffUser>>;
      const post = async (path: string, body: object = {}) => {
        const res = await api.post(path, body, {
          headers: owner.headers,
          validateStatus: () => true,
        });
        expect([path, res.status, res.status === 200 ? "" : res.data]).toEqual([path, 200, ""]);
        return res.data;
      };

      beforeEach(async () => {
        sent = [];
        await seedRoles(getContainer());
        await configureEmail(getContainer());
        jest.spyOn(global, "fetch").mockImplementation(brevo);
        owner = await staffUser(getContainer(), "owner");
      });
      afterEach(() => jest.restoreAllMocks());

      const newOrder = async (locale?: string) =>
        (
          await placeOrder(api, getContainer(), {
            option: DELIVERY_DHAKA,
            provider: COD_PROVIDER,
            quantity: 2,
            locale,
          })
        ).order as { id: string; display_id: number };
      const read = async (id: string) =>
        (
          await getContainer()
            .resolve(ContainerRegistrationKeys.QUERY)
            .graph({ entity: "order", fields: ["items.id", "fulfillments.id"], filters: { id } })
        ).data[0] as unknown as { items: { id: string }[]; fulfillments: { id: string }[] };
      const setQuantity = async (id: string, quantity: number) =>
        post(`/admin/order-edits/${id}/items/item/${(await read(id)).items[0]!.id}`, { quantity });
      const edit = async (id: string, quantity: number, request?: { no_notification: boolean }) => {
        await post("/admin/order-edits", { order_id: id });
        await setQuantity(id, quantity);
        if (request) await post(`/admin/order-edits/${id}/request`, request);
        await post(`/admin/order-edits/${id}/confirm`);
      };
      const pack = async (id: string, quantity: number) => {
        const items = [{ id: (await read(id)).items[0]!.id, quantity }];
        await post(`/admin/orders/${id}/fulfillments`, { items });
        return { items, id: (await read(id)).fulfillments[0]!.id };
      };
      const edits = () => sent.filter((s) => /was changed|পরিবর্তন করা হয়েছে/.test(s.subject));

      it("one email per confirmed edit: what changed, the new total and what is still to pay", async () => {
        const order = await newOrder();
        await edit(order.id, 3, { no_notification: false });
        const mail = await waitFor(() => edits()[0]);
        expect(mail).toMatchObject({
          to: "shopper@example.test",
          subject: `Your order #${order.display_id} was changed`,
        });
        expect(mail!.text).toContain("quantity now 3 (was 2)");
        expect(mail!.text).toContain("New total: ৳15,080");
        expect(mail!.text).toContain("Still to pay: ৳15,080");
        await settle();
        expect(edits()).toHaveLength(1);

        // The row holds ids only: no name, product or amount.
        const rows = await getContainer().resolve(Modules.NOTIFICATION).listNotifications({});
        const row = rows.find((r) => r.template === "order-edited")!;
        expect(row.data).toEqual({ order_id: order.id, locale: "en", version: 2 });
      });

      it("the next edit has its own email; one with the switch off, or that changes nothing, has none", async () => {
        const order = await newOrder("bn");
        await edit(order.id, 3, { no_notification: true });
        await settle();
        expect(edits()).toHaveLength(0);

        await post("/admin/order-edits", { order_id: order.id });
        await setQuantity(order.id, 3);
        await post(`/admin/order-edits/${order.id}/confirm`);
        await settle();
        expect(edits()).toHaveLength(0);

        await edit(order.id, 1);
        const mail = await waitFor(() => edits()[0]);
        expect(mail!.text).toContain("পরিমাণ এখন 1 (আগে ছিল 3)");
        expect(mail!.text).toContain("নতুন মোট: ৳5,080");
        expect(mail!.text).toContain("দেওয়া বাকি: ৳5,080");
      });

      it("the shop switched the email off: none", async () => {
        const off = { enabled: false, subject: { en: "", bn: "" }, body: { en: "", bn: "" } };
        await post("/admin/settings/notifications", {
          value: { templates: { order_edited: { email: off } } },
        });
        await edit((await newOrder()).id, 3);
        await settle();
        expect(edits()).toHaveLength(0);
      });

      it("the parcel's email names its cash; an edit after it left names the total only", async () => {
        const order = await newOrder();
        const parcel = await pack(order.id, 2);
        await post(`/admin/orders/${order.id}/fulfillments/${parcel.id}/shipments`, {
          items: parcel.items,
          labels: [{ tracking_number: "TRACK-001", tracking_url: "", label_url: "" }],
          additional_data: { courier: "Pathao" },
        });
        const shipped = await waitFor(() => sent.find((s) => s.subject.includes("on its way")));
        expect(shipped!.text).toContain("Please keep ৳10,080 in cash ready for this parcel.");

        await edit(order.id, 3);
        const mail = await waitFor(() => edits()[0]);
        expect(mail!.text).toContain("New total: ৳15,080");
        expect(mail!.text).not.toMatch(/to pay/i);
        expect(mail!.text).toContain("Please contact us about your payment.");
      });

      it("an order with an exchange: no amount to pay, in either email", async () => {
        const order = await newOrder();
        await getContainer()
          .resolve(Modules.ORDER)
          .createOrderExchanges({ order_id: order.id } as never);
        await edit(order.id, 3);
        const mail = await waitFor(() => edits()[0]);
        expect(mail!.text).toContain("New total: ৳15,080");
        expect(mail!.text).not.toMatch(/to pay/i);
        expect(mail!.text).toContain("Please contact us about your payment.");

        const parcel = await pack(order.id, 3);
        const path = `/admin/orders/${order.id}/fulfillments/${parcel.id}`;
        await post(`${path}/shipments`, {
          items: parcel.items,
          labels: [],
          no_notification: true,
          additional_data: { courier: "own_delivery" },
        });
        await post(`${path}/events`, { key: randomUUID(), status: "out_for_delivery" });
        const out = await waitFor(() => sent.find((s) => s.subject.includes("out for delivery")));
        expect(out!.text).not.toMatch(/cash/i);
        expect(out!.text).toContain("Please contact us about your payment.");
      });

      it("mark as delivered follows the switch", async () => {
        const deliver = async (body: object) => {
          const order = await newOrder();
          const { id } = await pack(order.id, 2);
          await post(`/admin/orders/${order.id}/fulfillments/${id}/mark-as-delivered`, body);
        };
        const delivered = () => sent.filter((s) => s.subject.includes("has been delivered"));
        await deliver({ no_notification: true });
        await settle();
        expect(delivered()).toHaveLength(0);
        await deliver({ no_notification: false });
        await waitFor(() => delivered()[0]);
        expect(delivered()).toHaveLength(1);
      });
    });
  },
});
