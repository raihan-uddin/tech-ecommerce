import { Modules } from "@medusajs/framework/utils";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { buildOrderEmailData } from "../../src/lib/email/order-emails";
import { missingLocks } from "../../src/lib/missing-locks";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { BUILDER_ACCOUNT_MODULE } from "../../src/modules/builder-account";
import type BuilderAccountModuleService from "../../src/modules/builder-account/service";
import { DEMAND_MODULE } from "../../src/modules/demand";
import type DemandModuleService from "../../src/modules/demand/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import {
  seedBuilderCatalogue,
  seedDoorProducts,
  setPackageBuilderSwitch,
} from "../helpers/builder";
import { loadAllClients } from "../helpers/clients";

jest.setTimeout(180 * 1000);

// The Security Package Builder's store routes (issue 606): behind their own switch, priced by the
// server, a lock that is out of stock asked for with a name and mobile and never a cart line. The
// CCTV builder is on for this backend, so what refuses a security package is the route itself.
jest.mock("../../src/lib/client", () => {
  const actual = jest.requireActual("../../src/lib/client");
  const [first] = jest.requireActual("../helpers/clients").loadAllClients();
  return {
    ...actual,
    loadClient: async (id?: string) => {
      const c = await actual.loadClient(id || first.id);
      return { ...c, features: { ...c.features, packageBuilder: true, installation: true } };
    },
  };
});

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const EVALUATE = "/store/builder/security/evaluate";
const TERMINALS = "/store/builder/security/terminals";
/** A wooden door: its lock is out of stock. A metal door: its lock is in stock. */
const door = (type: string, count = 1) => ({
  answers: { place: "office", purpose: "access", doors: [{ type, count }], escape_door: false },
});
const contact = { name: "Asha", phone: "+880 1700-000001" };

type Line = {
  id: string;
  variant_id: string;
  quantity: number;
  unit_price: number;
  metadata?: { package?: Record<string, unknown> } | null;
};
type Opts = { headers: Record<string, string>; validateStatus: () => boolean };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("Security builder (issue 606)", () => {
      let guest: Opts;
      let regionId: string;
      let variant: Awaited<ReturnType<typeof seedDoorProducts>>;
      let demand: DemandModuleService;

      beforeEach(async () => {
        resetRateLimits();
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        guest = { headers: { "x-publishable-api-key": seeded.publishableKey }, ...ok };
        regionId = seeded.regionId;
        await seedBuilderCatalogue(container, seeded.salesChannelId);
        variant = await seedDoorProducts(container, seeded.salesChannelId);
        await setPackageBuilderSwitch(container, true, "security_builder");
        demand = container.resolve(DEMAND_MODULE);
      });

      const evaluate = (body: object) => api.post(EVALUATE, body, guest);
      const newCart = async (who = guest) =>
        (await api.post("/store/carts", { region_id: regionId }, who)).data.cart.id as string;
      const lines = async (cartId: string, who = guest) =>
        (await api.get(`/store/carts/${cartId}`, who)).data.cart.items as Line[];
      const add = (cartId: string, request: object, extra: object = {}, who = guest, rest = {}) =>
        api.post(
          `/store/carts/${cartId}/packages`,
          { source: { kind: "security", request, ...extra }, ...rest },
          who,
        );
      const requests = () => demand.listProductRequests({});
      const said = (res: { status: number; data: unknown }) =>
        `${res.status} ${JSON.stringify(res.data).slice(0, 400)}`;
      async function signUp(phone: string): Promise<Opts> {
        const password = ["door", "pkg", "606"].join("-");
        const { data } = await api.post("/auth/customer/phonepass/register", { phone, password });
        const as = (token: string) => ({
          headers: { ...guest.headers, authorization: `Bearer ${token}` },
          ...ok,
        });
        await api.post("/store/customers", { email: `${phone}@example.test` }, as(data.token));
        const login = await api.post("/auth/customer/phonepass", { identifier: phone, password });
        return as(login.data.token);
      }

      it("switched off (the default): every route answers 404, also with the CCTV builder on", async () => {
        const container = getContainer();
        const cartId = await newCart();
        const added = await add(cartId, door("metal"));
        expect(said(added)).toMatch(/^200 /);
        await setPackageBuilderSwitch(container, false, "security_builder");
        const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        const [theme] = await settings.listShopSettings({ key: "theme" });
        const noFlag = { flags: { package_builder: true } };
        for (const value of [theme!.value, noFlag]) {
          await settings.updateShopSettings({ id: theme!.id, value: value as never });
          expect((await evaluate(door("metal"))).status).toBe(404);
          expect((await api.post(TERMINALS, door("metal"), guest)).status).toBe(404);
          expect((await add(cartId, door("wooden"), { contact })).status).toBe(404);
        }
        expect(await requests()).toHaveLength(0);
        // The CCTV builder goes by its own switch, and a cart can still drop the package it holds.
        const cctv = { answers: { place: "home", cameras: { indoor: 2, outdoor: 0 } } };
        expect((await api.post("/store/builder/cctv/evaluate", cctv, guest)).status).toBe(200);
        const drop = `/store/carts/${cartId}/packages/${added.data.package_id}`;
        expect((await api.delete(drop, guest)).status).toBe(200);
        expect(await lines(cartId)).toHaveLength(0);
        // And the other way round: only the Security builder on.
        await setPackageBuilderSwitch(container, true, "security_builder");
        await setPackageBuilderSwitch(container, false);
        expect((await evaluate(door("metal"))).status).toBe(200);
        expect((await api.post("/store/builder/cctv/evaluate", cctv, guest)).status).toBe(404);
      });

      it("evaluate: the shop's prices, a requested lock without one, no cost", async () => {
        const res = await evaluate({
          ...door("wooden", 2),
          seen_prices: { [variant.terminal]: 1 },
        });
        expect(said(res)).toMatch(/^200 /);
        const { status, lines: parts, requested, totals, checks } = res.data;
        expect(status).toBe("ok");
        expect(
          parts.map((l: { role: string; unit_price: number; quantity: number }) => [
            l.role,
            l.unit_price,
            l.quantity,
          ]),
        ).toEqual([
          ["terminal", 9000, 2],
          ["bracket", 400, 2],
          ["exit_button", 300, 2],
          ["power_supply", 900, 2],
        ]);
        expect(totals.items).toBe(21200);
        expect(requested).toEqual([
          expect.objectContaining({ variant_id: variant.lock, quantity: 2 }),
        ]);
        expect(JSON.stringify(requested)).not.toMatch(/price|\b2500\b|\b5000\b/);
        expect(checks.map((c: { id: string }) => c.id)).toContain("price_changed");
        expect(JSON.stringify(res.data)).not.toMatch(/"cost/);
      });

      it("terminals: the shop's devices with the reason when one cannot be chosen, no cost", async () => {
        const terminals = (body: object) => api.post(TERMINALS, body, guest);
        const res = await terminals(door("wooden", 2));
        expect(said(res)).toMatch(/^200 /);
        const own = res.data.options.find(
          (o: { variant_id: string }) => o.variant_id === variant.terminal,
        );
        expect(own).toMatchObject({ disabled: false, price_difference: 0 });
        expect(own.functions).toContain("access");
        // Only these fields: no cost, supplier, SKU or stock count.
        const fields =
          "brand disabled disabled_reason functions path price price_difference product_id stock thumbnail title variant_id";
        for (const o of res.data.options as object[]) {
          expect(fields.split(" ")).toEqual(expect.arrayContaining(Object.keys(o)));
        }
        // Nothing is offered while the door question is not answered.
        const answers = { ...door("wooden").answers, escape_door: undefined };
        expect((await terminals({ answers })).status).toBe(400);
        // Limited together with the other builder routes: 60 a minute per IP.
        const statuses: number[] = [];
        for (let i = 0; i < 59; i++) statuses.push((await terminals({ answers })).status);
        expect(statuses.slice(-2)).toEqual([400, 429]);
        expect((await evaluate(door("metal"))).status).toBe(429);
      });

      it("evaluate: a bad body is a 400, and an escape door is an engineer's job", async () => {
        const { answers } = door("metal");
        const unanswered = { ...answers, escape_door: undefined };
        for (const body of [
          { answers: unanswered },
          { answers: { ...unanswered, purpose: "access_attendance" } },
          { answers: { ...answers, doors: [] } },
          { answers: { ...answers, doors: [{ type: "metal", count: 0 }] } },
          { answers, price: 1 },
        ]) {
          expect([body, (await evaluate(body)).status]).toEqual([body, 400]);
        }
        const escape = await evaluate({ answers: { ...answers, escape_door: true } });
        expect(escape.data).toMatchObject({ status: "incomplete" });
        expect(escape.data.actions).toContain("ask_engineer");
        const cartId = await newCart();
        const res = await add(cartId, { answers: { ...answers, escape_door: true } }, { contact });
        expect(res.status).toBe(409);
        expect(res.data).toMatchObject({ code: "package_not_ready", status: "incomplete" });
        expect(await lines(cartId)).toHaveLength(0);
        expect(await requests()).toHaveLength(0);
      });

      it("everything in stock: one group at the shop's prices, no contact asked, none stored", async () => {
        const cartId = await newCart();
        const res = await add(cartId, door("metal"));
        expect(said(res)).toMatch(/^200 /);
        expect(res.data.requested).toBeUndefined();
        const id = res.data.package_id as string;
        const items = await lines(cartId);
        expect(items.map((l) => [l.metadata!.package!.role, l.variant_id, l.unit_price])).toEqual(
          expect.arrayContaining([
            ["terminal", variant.terminal, 9000],
            ["lock", variant.gate, 4000],
            ["bracket", variant.bracket, 400],
            ["exit_button", variant.button, 300],
            ["power_supply", variant.power, 900],
          ]),
        );
        expect(items).toHaveLength(5);
        const pkg = items[0]!.metadata!.package!;
        expect(pkg).toMatchObject({ id, label: { en: "Door access package · Office · 1 door" } });
        const state = JSON.parse(Buffer.from(String(pkg.edit), "base64url").toString());
        expect(state).toEqual({
          builder: "security",
          ...door("metal"),
          picks: { terminal: { variant_id: variant.terminal } },
          replace: id,
        });
        // The stored state is a valid request again.
        const again = await evaluate({ answers: state.answers, picks: state.picks });
        expect(again.data.status).toBe("ok");
        expect(await requests()).toHaveLength(0);
      });

      it("the exit button or the lock cannot leave the package on its own; the package can", async () => {
        const cartId = await newCart();
        const id = (await add(cartId, door("metal"))).data.package_id as string;
        const before = await lines(cartId);
        for (const role of ["exit_button", "lock"]) {
          const line = before.find((l) => l.metadata!.package!.role === role)!;
          const path = `/store/carts/${cartId}/line-items/${line.id}`;
          expect([role, (await api.delete(path, guest)).status]).toEqual([role, 400]);
          expect([role, (await api.post(path, { quantity: 0 }, guest)).status]).toEqual([
            role,
            400,
          ]);
          expect([role, (await api.post(path, { quantity: 2 }, guest)).status]).toEqual([
            role,
            400,
          ]);
        }
        expect(await lines(cartId)).toHaveLength(before.length);
        expect((await api.delete(`/store/carts/${cartId}/packages/${id}`, guest)).status).toBe(200);
        expect(await lines(cartId)).toHaveLength(0);
      });

      it("a lock out of stock: refused without a contact, saying why; nothing added or stored", async () => {
        const cartId = await newCart();
        const res = await add(cartId, door("wooden"));
        expect(res.status).toBe(409);
        expect(res.data).toMatchObject({
          code: "contact_needed",
          text: { en: expect.stringContaining("call you about this lock"), bn: expect.any(String) },
          requested: [{ variant_id: variant.lock, quantity: 1 }],
        });
        for (const bad of [{ name: "Asha" }, { name: "Asha", phone: "0212345678" }]) {
          expect((await add(cartId, door("wooden"), { contact: bad })).status).toBe(400);
        }
        expect(await lines(cartId)).toHaveLength(0);
        expect(await requests()).toHaveLength(0);
      });

      it("with a contact: the lock is a product request, never a cart line; repeats keep one open request", async () => {
        const me = await signUp("01700000009");
        const cartId = await newCart(me);
        const res = await add(cartId, door("wooden"), { contact }, me);
        expect(said(res)).toMatch(/^200 /);
        expect(res.data.requested).toEqual([
          expect.objectContaining({ variant_id: variant.lock, quantity: 1 }),
        ]);
        const inCart = await lines(cartId, me);
        expect(inCart).toHaveLength(4);
        expect(inCart.map((l) => l.variant_id)).not.toContain(variant.lock);
        const [customer] = await getContainer()
          .resolve(Modules.CUSTOMER)
          .listCustomers({ email: "01700000009@example.test" });
        const [stored, ...more] = await requests();
        expect(more).toEqual([]);
        expect(stored).toMatchObject({
          name: "Asha",
          phone: "01700000001",
          email: null,
          variant_id: variant.lock,
          quantity: 1,
          status: "open",
          locale: "en",
          customer_id: customer!.id,
          note: "Door access package · Office · 1 door",
        });

        // Edited and added again, at the same moment from another cart, in another spelling.
        const replace = res.data.package_id as string;
        const same = { contact: { ...contact, phone: "01700000001", locale: "bn" } };
        const other = await newCart();
        const both = await Promise.all([
          add(cartId, door("wooden"), same, me, { replace }),
          add(other, door("wooden"), same),
        ]);
        expect(both.map((r) => r.status)).toEqual([200, 200]);
        expect(await lines(cartId, me)).toHaveLength(4);
        // The account keeps its one request; the guest with the same mobile gets their own.
        expect((await requests()).map((r) => r.customer_id).sort()).toEqual([customer!.id, null]);
        // Another quantity or another mobile is another request; so is one after staff closed it.
        await add(other, door("wooden", 2), { contact });
        await add(other, door("wooden"), { contact: { ...contact, phone: "01700000002" } });
        expect(await requests()).toHaveLength(4);
        await demand.updateProductRequests({ id: stored!.id, status: "closed" });
        await add(cartId, door("wooden"), { contact }, me);
        expect(await requests()).toHaveLength(5);
      });

      it("a lock that is missing is named on the order's lines, for staff; a full package says nothing", async () => {
        const container = getContainer();
        const { data } = await api.post(
          "/store/carts",
          {
            region_id: regionId,
            email: "shopper@example.test",
            shipping_address: {
              first_name: "Test",
              last_name: "Shopper",
              address_1: "Road 1",
              city: "Dhaka",
              country_code: "bd",
              phone: "01700000000",
            },
          },
          guest,
        );
        const cartId = data.cart.id as string;
        expect((await add(cartId, door("wooden", 2), { contact })).status).toBe(200);
        expect((await add(cartId, door("metal"))).status).toBe(200);
        const options = await container
          .resolve(Modules.FULFILLMENT)
          .listShippingOptions({}, { relations: ["type"] });
        const option_id = options.find((o) => o.type.code === DELIVERY_DHAKA)!.id;
        await api.post(`/store/carts/${cartId}/shipping-methods`, { option_id }, guest);
        const paid = await api.post("/store/payment-collections", { cart_id: cartId }, guest);
        await api.post(
          `/store/payment-collections/${paid.data.payment_collection.id}/payment-sessions`,
          { provider_id: COD_PROVIDER },
          guest,
        );
        const done = await api.post(`/store/carts/${cartId}/complete`, {}, guest);
        expect(done.data.type).toBe("order");
        const order = await container
          .resolve(Modules.ORDER)
          .retrieveOrder(done.data.order.id, { relations: ["items"] });
        const missing = missingLocks(order.items as never);
        const mail = await buildOrderEmailData(container, order.id, "en");
        expect(mail!.order.missing_locks).toEqual(missing);
        expect(missing).toEqual([
          {
            variant_id: variant.lock,
            title: expect.stringContaining("Magnetic Lock"),
            quantity: 2,
          },
        ]);
        expect(order.items!.map((i) => i.variant_id)).not.toContain(variant.lock);
        // Who to call stays with the product request, never on the order's lines.
        expect(JSON.stringify(order.items)).not.toContain("Asha");
      });

      it("a customer's own list is the same whether or not somebody else asked first", async () => {
        const me = await signUp("01700000009");
        const cartId = await newCart(me);
        const added = async (phone: string) => {
          const list = async () => (await api.get("/store/demand/requests", me)).data.requests;
          const before = (await list()).length;
          const res = await add(cartId, door("wooden"), { contact: { name: "Asha", phone } }, me);
          return [res.status, Object.keys(res.data).sort(), (await list()).length - before];
        };
        // One mobile a guest and another account already asked with, one nobody did.
        const taken = { contact: { name: "Bina", phone: "01700000001" } };
        const them = await signUp("01700000008");
        await add(await newCart(), door("wooden"), taken);
        await add(await newCart(them), door("wooden"), taken, them);
        const first = await added("01700000001");
        expect(first).toEqual([200, expect.any(Array), 1]);
        expect(await added("01700000002")).toEqual(first);
      });

      it("two parallel requests from one mobile make one request", async () => {
        const carts = await Promise.all([newCart(), newCart(), newCart()]);
        const all = await Promise.all(carts.map((c) => add(c, door("wooden"), { contact })));
        expect(all.map((r) => r.status)).toEqual([200, 200, 200]);
        expect(await requests()).toHaveLength(1);
      });

      it("a cart that does not exist stores no request; product requests turned off refuse", async () => {
        expect((await add("cart_missing", door("wooden"), { contact })).status).toBe(404);
        const settings = getContainer().resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        const value = { notify_me: true, product_requests: false };
        const [row] = await settings.listShopSettings({ key: "demand" });
        if (row) await settings.updateShopSettings({ id: row.id, value });
        else await settings.createShopSettings({ key: "demand", value });
        const cartId = await newCart();
        expect((await add(cartId, door("wooden"), { contact })).status).toBe(400);
        expect(await lines(cartId)).toHaveLength(0);
        expect(await requests()).toHaveLength(0);
      });

      it("a contact counts against the product request form's limit per mobile", async () => {
        const cartId = await newCart();
        const form = () =>
          api.post(
            "/store/demand/requests",
            { product_text: "A long cable", name: "Asha", phone: "01700000001" },
            guest,
          );
        for (let i = 0; i < 4; i++) expect((await form()).status).toBe(201);
        expect((await add(cartId, door("wooden"), { contact })).status).toBe(200);
        expect((await add(cartId, door("wooden"), { contact })).status).toBe(429);
        // Without a contact the cart is only behind the builder's own limits.
        expect((await add(cartId, door("metal"))).status).toBe(200);
      });

      it("no quotation, share link, saved package or lead takes a security package, and nothing is stored", async () => {
        const me = await signUp("01700000008");
        const request = door("wooden");
        const saved = await api.post(
          "/store/customers/me/packages",
          {
            name: "Home kit",
            request: { answers: { place: "home", cameras: { indoor: 2, outdoor: 0 } } },
          },
          me,
        );
        expect(saved.status).toBe(201);
        const lead = { kind: "engineer", name: "Asha", phone: "01700000001", area: "Uttara" };
        for (const [path, body] of [
          ["/store/builder/cctv/quote", { request, locale: "en" }],
          ["/store/builder/cctv/quote/email", { request, locale: "en", email: "a@example.test" }],
          ["/store/builder/cctv/share", { request }],
          ["/store/builder/leads", { ...lead, request }],
          ["/store/customers/me/packages", { name: "Door", request }],
          [`/store/customers/me/packages/${saved.data.package.id}`, { request }],
        ] as [string, object][]) {
          expect([path, (await api.post(path, body, me)).status]).toEqual([path, 400]);
        }
        const accounts =
          getContainer().resolve<BuilderAccountModuleService>(BUILDER_ACCOUNT_MODULE);
        expect(await accounts.listSharedPackages({})).toHaveLength(0);
        expect(await accounts.listQuotations({})).toHaveLength(0);
        expect(await accounts.listSavedPackages({})).toEqual([
          expect.objectContaining({ name: "Home kit", builder: "cctv" }),
        ]);
        expect(await demand.listBuilderLeads({})).toHaveLength(0);
        expect(await requests()).toHaveLength(0);
      });
    });
  },
});
