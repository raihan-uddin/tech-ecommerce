import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { resetBuilderCache } from "../../src/lib/builder";
import { installationRows, orderInstallations } from "../../src/lib/builder/order-installation";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { seedBuilderCatalogue } from "../helpers/builder";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

// What a package's installation costs is kept with the package and goes onto the order as the
// customer confirmed it (issue 2106). It is paid when the shop installs: in no total.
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
// The quick package (2 cameras) costs 10,300 with the seeded prices: in the first band.
const PARTS = 10300;
const BANDS = [
  { up_to: PARTS, price: 1000 },
  { up_to: 50000, price: 2500 },
];

type Pkg = { id: string; install?: string; install_amount?: number | null; edit?: string };
type Line = {
  id: string;
  variant_id: string | null;
  quantity: number;
  unit_price: number;
  metadata?: { package?: Pkg } | null;
};

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("a package's installation amount (issue 2106)", () => {
      let container: MedusaContainer;
      let headers: Record<string, string>;
      let owner: Record<string, string>;
      let regionId: string;
      let variant: Record<string, string>;

      const setInstallation = async (change: Record<string, unknown>) => {
        const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        const [row] = await settings.listShopSettings({ key: "builder" });
        const value = row!.value as { installation: Record<string, unknown> };
        await settings.updateShopSettings({
          id: row!.id,
          value: { ...value, installation: { ...value.installation, ...change } },
        });
        resetBuilderCache();
      };

      beforeEach(async () => {
        resetRateLimits();
        container = getContainer();
        const seeded = await seedStore(container, client!);
        headers = { "x-publishable-api-key": seeded.publishableKey };
        regionId = seeded.regionId;
        variant = await seedBuilderCatalogue(container, seeded.salesChannelId);
        await seedRoles(container);
        owner = (await staffUser(container, "owner")).headers;
        await setInstallation({ pricing: "bands", bands: BANDS });
      });
      afterEach(() => jest.restoreAllMocks());

      const read = async (cartId: string) =>
        (await api.get(`/store/carts/${cartId}`, { headers, ...ok })).data.cart as {
          items: Line[];
          item_total: number;
          total: number;
          payment_collection?: { payment_sessions: { status: string; amount: number }[] };
        };
      /** A cart at the checkout with the quick package in it; answers its id and the package's. */
      const cartWithPackage = async () => {
        const created = await api.post(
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
          { headers, ...ok },
        );
        const cartId = created.data.cart.id as string;
        const added = await api.post(
          `/store/carts/${cartId}/packages`,
          { source: { kind: "quick", request: { place: "home", indoor: 2, outdoor: 0 } } },
          { headers, ...ok },
        );
        expect(`${added.status} ${JSON.stringify(added.data).slice(0, 300)}`).toMatch(/^200 /);
        return [cartId, added.data.package_id as string] as const;
      };
      const packages = async (cartId: string) =>
        (await read(cartId)).items.map((l) => l.metadata!.package!);
      /** What a checkout page rendered from the cart as it is now sends. */
      const seenNow = async (cartId: string) => {
        const cart = await read(cartId);
        return {
          items_total: cart.item_total,
          lines: Object.fromEntries(cart.items.map((i) => [i.id, i.unit_price])),
          installations: Object.fromEntries(
            cart.items.map((i) => [
              i.metadata!.package!.id,
              i.metadata!.package!.install_amount ?? null,
            ]),
          ),
        };
      };
      const check = (cartId: string, seen?: unknown) =>
        api.post(`/store/carts/${cartId}/prices`, { seen }, { headers, ...ok });
      /** Staff raise the camera's price: the package's value moves into the next band. */
      const raiseCamera = async () => {
        const { data } = await api.get(`/admin/product-variants?id=${variant.cam}`, {
          headers: owner,
        });
        const res = await api.post(
          `/admin/products/${data.variants[0].product_id}/variants/${variant.cam}`,
          { prices: [{ currency_code: "bdt", amount: 1500 }] },
          { headers: owner, ...ok },
        );
        expect(res.status).toBe(200);
        resetBuilderCache();
      };
      const order = async (cartId: string) => {
        const options = await container
          .resolve(Modules.FULFILLMENT)
          .listShippingOptions({}, { relations: ["type"] });
        const shipped = await api.post(
          `/store/carts/${cartId}/shipping-methods`,
          { option_id: options.find((o) => o.type.code === DELIVERY_DHAKA)!.id },
          { headers, ...ok },
        );
        expect(shipped.status).toBe(200);
        const { data } = await api.post(
          "/store/payment-collections",
          { cart_id: cartId },
          { headers },
        );
        const session = await api.post(
          `/store/payment-collections/${data.payment_collection.id}/payment-sessions`,
          { provider_id: COD_PROVIDER },
          { headers, ...ok },
        );
        expect(session.status).toBe(200);
        return api.post(`/store/carts/${cartId}/complete`, {}, { headers, ...ok });
      };

      it("is kept with the package when it is added, and never part of the cart's total", async () => {
        const [cartId, id] = await cartWithPackage();
        const cart = await read(cartId);
        for (const l of cart.items) {
          expect(l.metadata!.package).toMatchObject({ id, install: "band", install_amount: 1000 });
        }
        expect(cart.item_total).toBe(PARTS);
        // Nothing changed since: the order is not held up.
        const res = await check(cartId, await seenNow(cartId));
        expect([res.status, res.data]).toEqual([200, { items_total: PARTS }]);
      });

      it("another amount now: asked once, in every tab, then the order carries the confirmed one", async () => {
        const [cartId, id] = await cartWithPackage();
        const seen = await seenNow(cartId);
        await raiseCamera();

        const asked = await check(cartId, seen);
        expect(asked.status).toBe(409);
        expect(asked.data).toMatchObject({
          code: "price_changed",
          items_total: { from: PARTS, to: PARTS + 100 },
          installations: [{ package_id: id, from: 1000, to: 2500, mode: "band" }],
        });
        expect(asked.data.installations[0].label.en).toMatch(/^CCTV package/);
        for (const p of await packages(cartId)) expect(p.install_amount).toBe(2500);

        // A second tab that still shows the old amount is asked too.
        const other = await check(cartId, seen);
        expect(other.data.installations).toEqual([
          expect.objectContaining({ from: 1000, to: 2500 }),
        ]);

        const confirmed = await check(cartId, await seenNow(cartId));
        expect([confirmed.status, confirmed.data]).toEqual([200, { items_total: PARTS + 100 }]);

        const placed = await order(cartId);
        expect(placed.data.type).toBe("order");
        const { items, item_total, total, shipping_total } = placed.data.order;
        // In no total: the order, and so the cash a courier collects, is parts and delivery.
        expect([item_total, total]).toEqual([PARTS + 100, PARTS + 100 + shipping_total]);
        for (const item of items) {
          // The customer's copy: the amount, without the state the package was built from.
          expect(item.metadata.package).toEqual({
            id,
            label: expect.objectContaining({ en: expect.any(String), bn: expect.any(String) }),
            install: "band",
            install_amount: 2500,
          });
        }
        const [stored] = await container
          .resolve(Modules.ORDER)
          .listOrders({ id: placed.data.order.id }, { relations: ["items"] });
        // Money is taken, and later given back, for the order's total only.
        const { data: paid } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "order",
          fields: ["total", "payment_collections.amount"],
          filters: { id: placed.data.order.id },
        });
        const collections = paid[0]!.payment_collections as { amount: unknown }[];
        expect(collections.map((p) => Number(p.amount))).toEqual([total]);
        const list = orderInstallations(stored!.items);
        expect(list).toEqual([
          expect.objectContaining({ package_id: id, mode: "band", amount: 2500 }),
        ]);
        expect(installationRows(list, "en")).toEqual([
          [
            expect.stringMatching(/^Installation \(CCTV package/),
            "৳2,500. Pay at installation. Not part of this order.",
          ],
        ]);
      });

      it("a page that sent no amounts is compared with the cart: asked once, no loop", async () => {
        const [cartId] = await cartWithPackage();
        await setInstallation({ bands: [{ up_to: 50000, price: 1800 }] });
        const first = await check(cartId);
        expect(first.data.installations).toEqual([
          expect.objectContaining({ from: 1000, to: 1800 }),
        ]);
        expect(first.data.changes).toEqual([]);
        expect((await check(cartId)).status).toBe(200);
      });

      it("what the page says it showed is only compared, never stored", async () => {
        const [cartId, id] = await cartWithPackage();
        const seen = await seenNow(cartId);
        const forged = await check(cartId, { ...seen, installations: { [id]: 1 } });
        expect(forged.status).toBe(409);
        expect(forged.data.installations).toEqual([expect.objectContaining({ from: 1, to: 1000 })]);
        for (const p of await packages(cartId)) expect(p.install_amount).toBe(1000);
        // Not an amount at all: read as "sent none".
        const odd = await check(cartId, { ...seen, installations: { [id]: "free" } });
        expect(odd.status).toBe(200);
        for (const p of await packages(cartId)) expect(p.install_amount).toBe(1000);
      });

      it("the shop now confirms by phone: no amount, said as that", async () => {
        const [cartId, id] = await cartWithPackage();
        const seen = await seenNow(cartId);
        await setInstallation({ pricing: "phone" });
        const asked = await check(cartId, seen);
        expect(asked.data.installations).toEqual([
          expect.objectContaining({ package_id: id, from: 1000, to: null, mode: "phone" }),
        ]);
        for (const p of await packages(cartId)) {
          expect(p).toMatchObject({ install: "phone", install_amount: null });
        }
        expect((await check(cartId, await seenNow(cartId))).status).toBe(200);
        const placed = await order(cartId);
        expect(placed.data.type).toBe("order");
        expect(installationRows(orderInstallations(placed.data.order.items), "bn")).toEqual([
          [expect.stringMatching(/^ইনস্টলেশন \(/), "দাম ফোনে নিশ্চিত করা হবে"],
        ]);
      });

      it("when it cannot be worked out the kept amount stays, nobody is asked, and the order goes through", async () => {
        const [cartId] = await cartWithPackage();
        const seen = await seenNow(cartId);
        await setInstallation({ bands: [{ up_to: 50000, price: 1800 }] });
        // The state the package was built from cannot be read: there is no answer, which is not
        // "no price".
        const cart = await read(cartId);
        await container.resolve(Modules.CART).updateLineItems(
          cart.items.map((l) => ({
            id: l.id,
            metadata: { package: { ...l.metadata!.package!, edit: "bm90IGEgc3RhdGU" } },
          })),
        );
        const res = await check(cartId, seen);
        expect([res.status, res.data]).toEqual([200, { items_total: PARTS }]);
        for (const p of await packages(cartId)) expect(p.install_amount).toBe(1000);
        const placed = await order(cartId);
        expect(placed.data.type).toBe("order");
        expect(placed.data.order.items[0].metadata.package.install_amount).toBe(1000);
      });

      it("a cart from before the amount was kept: told the amount once; the write keeps an open payment", async () => {
        const [cartId, id] = await cartWithPackage();
        const cartModule = container.resolve(Modules.CART);
        const before = await read(cartId);
        await cartModule.updateLineItems(
          before.items.map((l) => {
            const old = { ...l.metadata!.package! };
            delete old.install_amount;
            return { id: l.id, metadata: { package: old } };
          }),
        );
        expect(orderInstallations((await read(cartId)).items)).toEqual([]);
        // The payment is started first, as on a page left open at the payment step.
        const { data } = await api.post(
          "/store/payment-collections",
          { cart_id: cartId },
          { headers },
        );
        const session = await api.post(
          `/store/payment-collections/${data.payment_collection.id}/payment-sessions`,
          { provider_id: COD_PROVIDER },
          { headers, ...ok },
        );
        expect(session.status).toBe(200);

        const asked = await check(cartId, await seenNow(cartId));
        expect(asked.data.installations).toEqual([
          expect.objectContaining({ package_id: id, from: null, to: 1000 }),
        ]);
        const after = await read(cartId);
        expect(after.payment_collection?.payment_sessions).toEqual([
          expect.objectContaining({ status: "pending", amount: after.total }),
        ]);
        expect(after.total).toBe(before.total);
      });
    });
  },
});
