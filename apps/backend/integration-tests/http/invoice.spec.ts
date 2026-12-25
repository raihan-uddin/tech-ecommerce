import { randomUUID } from "node:crypto";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { MAX_INVOICES } from "../../src/api/admin/invoices/route";
import { MAX_INVOICES as SCREEN_MAX } from "../../src/admin/lib/invoice";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import { buildInvoices } from "../../src/lib/invoice/data";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA } from "../../src/lib/seed-store";
import { seedSettings } from "../../src/lib/settings/seed-settings";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { placeOrder } from "../helpers/checkout";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
// Made up for each run and built from parts, so no credential-looking text sits in the repo.
const signInWord = ["w", randomUUID()].join("-");

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("invoice PDF (#345)", () => {
      const pdf = (path: string, headers: object) =>
        api.get(path, { headers, responseType: "arraybuffer", validateStatus: () => true });
      const isPdf = (res: { status: number; headers: Record<string, string>; data: Buffer }) =>
        res.status === 200 &&
        String(res.headers["content-type"]).startsWith("application/pdf") &&
        Buffer.from(res.data).subarray(0, 5).toString() === "%PDF-";

      beforeEach(async () => {
        resetRateLimits();
        const container = getContainer();
        await seedRoles(container);
        await seedSettings(container, client);
      });

      it("staff with orders.view print one invoice or a batch; other roles are refused; nothing is audited", async () => {
        const container = getContainer();
        const { order } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const second = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const support = await staffUser(container, "support_readonly");
        const writer = await staffUser(container, "writer");
        const one = `/admin/orders/${order.id}/invoice.pdf`;
        const audit = container.resolve<{ listAuditEntries(f: object): Promise<unknown[]> }>(
          AUDIT_LOG_MODULE,
        );
        const before = (await audit.listAuditEntries({})).length;

        expect(isPdf(await pdf(one, support.headers))).toBe(true);
        expect(isPdf(await pdf(`${one}?locale=bn`, support.headers))).toBe(true);
        expect((await pdf(one, writer.headers)).status).toBe(403);
        expect((await pdf(one, {})).status).toBe(401);
        expect((await pdf("/admin/orders/order_missing/invoice.pdf", support.headers)).status).toBe(
          404,
        );

        const batch = (ids: string[]) => `/admin/invoices?locale=bn&order_ids=${ids.join(",")}`;
        const both = await pdf(batch([order.id, second.order.id]), support.headers);
        expect(isPdf(both)).toBe(true);
        expect(
          Buffer.from(both.data)
            .toString("latin1")
            .match(/\/Type \/Page\b/g),
        ).toHaveLength(2);
        expect((await pdf(batch([order.id]), writer.headers)).status).toBe(403);
        expect((await pdf("/admin/invoices", support.headers)).status).toBe(400);
        expect(SCREEN_MAX).toBe(MAX_INVOICES); // the screen's limit is the server's
        const tooMany = Array.from({ length: MAX_INVOICES + 1 }, (_, i) => `order_${i}`);
        expect((await pdf(batch(tooMany), support.headers)).status).toBe(400);

        expect((await audit.listAuditEntries({})).length).toBe(before);
      });

      it("one staff member opens 30 single invoices in 15 minutes, then 429; others are not held up", async () => {
        const container = getContainer();
        const { order } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const support = await staffUser(container, "support_readonly");
        const manager = await staffUser(container, "order_manager");
        const one = `/admin/orders/${order.id}/invoice.pdf`;
        const statuses: number[] = [];
        for (let i = 0; i < 31; i++) statuses.push((await pdf(one, support.headers)).status);
        expect(statuses.slice(0, 30).every((status) => status === 200)).toBe(true);
        expect(statuses[30]).toBe(429);
        // Counted per staff member, and apart from the batch route.
        expect((await pdf(one, manager.headers)).status).toBe(200);
        expect((await pdf(`/admin/invoices?order_ids=${order.id}`, support.headers)).status).toBe(
          200,
        );
      });

      it("legal details on the invoice are the ones saved in settings", async () => {
        const container = getContainer();
        const { order } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const empty = (await buildInvoices(container, [order.id], "en"))[0]!;
        expect(empty.number).toBe(order.display_id);
        expect(empty.vat).toEqual([]); // the seeded VAT rate is 0
        // Not entered yet: the id is left off the invoice (no "Trade licence: —").
        expect(empty.seller.legal.map((l) => l.id)).not.toContain("trade_licence");

        const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        const [row] = await settings.listShopSettings({ key: "business" });
        const value = row!.value as { legal: object; legal_name: string };
        await settings.updateShopSettings({
          id: row!.id,
          value: {
            ...value,
            legal_name: "Invoice Test Ltd",
            legal: { ...value.legal, trade_licence: "TRAD/TEST/0001", tin: "123456789012" },
          },
        });
        const filled = (await buildInvoices(container, [order.id], "en"))[0]!;
        expect(filled.seller.legal_name).toBe("Invoice Test Ltd");
        expect(filled.seller.legal).toEqual(
          expect.arrayContaining([
            { id: "trade_licence", value: "TRAD/TEST/0001" },
            { id: "tin", value: "123456789012" },
          ]),
        );
      });

      it("a customer downloads the invoice of their own order only", async () => {
        const container = getContainer();
        const first = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const pk = { "x-publishable-api-key": first.seeded.publishableKey };
        const signUp = async (phone: string) => {
          const { data } = await api.post("/auth/customer/phonepass/register", {
            phone,
            password: signInWord,
          });
          const authorization = `Bearer ${data.token as string}`;
          await api.post(
            "/store/customers",
            { email: `${phone}@example.test` },
            { headers: { ...pk, authorization } },
          );
          const login = await api.post("/auth/customer/phonepass", {
            identifier: phone,
            password: signInWord,
          });
          return `Bearer ${login.data.token as string}`;
        };
        const owner = await signUp("01711000001");
        const stranger = await signUp("01711000002");
        const { order } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          authorization: owner,
        });
        const path = `/store/orders/${order.id}/invoice.pdf?locale=bn`;
        const bangla = await pdf(path, { ...pk, authorization: owner });
        expect(isPdf(bangla)).toBe(true);
        // In the language that was asked for (issue 2077): the document says which one it is.
        const language = (res: { data: Buffer }) =>
          /\/Lang \((\w+)\)/.exec(Buffer.from(res.data).toString("latin1"))?.[1];
        expect(language(bangla)).toBe("bn");
        const english = await pdf(path.replace("=bn", "=en"), { ...pk, authorization: owner });
        expect(language(english)).toBe("en");
        expect((await pdf(path, { ...pk, authorization: stranger })).status).toBe(404);
        expect((await pdf(path, pk)).status).toBe(401);
        // A guest order has no customer account: nobody downloads it from the store API.
        const guest = `/store/orders/${first.order.id}/invoice.pdf`;
        expect((await pdf(guest, { ...pk, authorization: stranger })).status).toBe(404);
      });
    });
  },
});
