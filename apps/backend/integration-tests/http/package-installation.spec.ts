import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { resetBuilderCache } from "../../src/lib/builder";
import { buildOrderEmailData } from "../../src/lib/email/order-emails";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { seedBuilderCatalogue } from "../helpers/builder";
import { loadAllClients } from "../helpers/clients";

jest.setTimeout(240 * 1000);

// The installation of a builder package on the order (issue 2106): paid when the shop installs,
// so it is said on the order and is in none of its amounts.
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

type Pkg = { id: string; install?: string; install_amount?: number | null; edit?: string };
type Line = { id: string; unit_price: number; metadata?: { package?: Pkg } | null };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("a package's installation on the order (issue 2106)", () => {
      let container: MedusaContainer;
      let headers: Record<string, string>;
      let regionId: string;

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
      const bands = (price: number) =>
        setInstallation({ pricing: "bands", bands: [{ up_to: 50000, price }] });

      beforeEach(async () => {
        resetRateLimits();
        container = getContainer();
        const seeded = await seedStore(container, client!);
        headers = { "x-publishable-api-key": seeded.publishableKey };
        regionId = seeded.regionId;
        await seedBuilderCatalogue(container, seeded.salesChannelId);
      });

      const read = async (cartId: string) =>
        (await api.get(`/store/carts/${cartId}`, { headers, ...ok })).data.cart as {
          items: Line[];
          item_total: number;
          total: number;
          payment_collection?: { payment_sessions: { status: string; amount: number }[] };
        };
      const packages = async (cartId: string) =>
        (await read(cartId)).items.map((l) => l.metadata!.package!);
      const cartWithPackage = async () => {
        const created = await api.post(
          "/store/carts",
          {
            region_id: regionId,
            email: "shopper@example.test",
            shipping_address: {
              first_name: "Test",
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
        return cartId;
      };
      /** What the checkout asks before it places the order; `shown`: the amount it had on screen. */
      const check = async (cartId: string, shown?: unknown) => {
        const cart = await read(cartId);
        const seen = {
          items_total: cart.item_total,
          lines: Object.fromEntries(cart.items.map((i) => [i.id, i.unit_price])),
          ...(shown !== undefined && {
            installations: { [cart.items[0]!.metadata!.package!.id]: shown },
          }),
        };
        const { status, data } = await api.post(
          `/store/carts/${cartId}/prices`,
          { seen },
          { headers, ...ok },
        );
        expect([status, data]).toEqual([200, { items_total: cart.item_total }]);
      };
      const startPayment = async (cartId: string) => {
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
        await startPayment(cartId);
        const { data } = await api.post(`/store/carts/${cartId}/complete`, {}, { headers, ...ok });
        expect(data.type).toBe("order");
        return data.order as {
          id: string;
          items: Line[];
          item_total: number;
          shipping_total: number;
          total: number;
        };
      };
      const said = async (orderId: string) =>
        (await buildOrderEmailData(container, orderId))!.order.installations;

      it("paid there: the order has the amount the checkout showed, in none of its totals", async () => {
        await bands(2600);
        const cartId = await cartWithPackage();
        const parts = (await read(cartId)).item_total;
        await check(cartId, 2600);
        const placed = await order(cartId);
        expect([placed.item_total, placed.total]).toEqual([parts, parts + placed.shipping_total]);
        for (const { metadata } of placed.items) {
          // The customer's copy, without the state the package was built from.
          expect(metadata!.package).toEqual({
            id: expect.stringMatching(/^pkg_/),
            label: expect.objectContaining({ en: expect.stringMatching(/^CCTV package/) }),
            install: "band",
            install_amount: 2600,
          });
        }
        expect(await said(placed.id)).toEqual([
          expect.objectContaining({ price: "paid_there", amount: 2600 }),
        ]);
      });

      it.each([
        ["the shop changed it while the checkout was open", 2500],
        ["the checkout showed none (its parts cost something else, or an older tab)", undefined],
        ["a browser that sends its own", 1],
        ["not an amount at all", "2600"],
      ])("not the one that was shown, no amount on the order: %s", async (_why, shown) => {
        await bands(2500);
        const cartId = await cartWithPackage();
        // An earlier press kept what was right then.
        await check(cartId, 2500);
        for (const p of await packages(cartId)) expect(p.install_amount).toBe(2500);
        await bands(2600);
        await check(cartId, shown);
        for (const p of await packages(cartId)) expect(p.install_amount).toBeNull();
        const placed = await order(cartId);
        expect(await said(placed.id)).toEqual([
          expect.objectContaining({ price: "paid_there", amount: null }),
        ]);
      });

      it("by phone: said on the order, with no amount kept anywhere", async () => {
        await setInstallation({ pricing: "phone" });
        const cartId = await cartWithPackage();
        await check(cartId, 2500);
        for (const p of await packages(cartId)) expect(p).not.toHaveProperty("install_amount");
        const placed = await order(cartId);
        expect(placed.items[0]!.metadata!.package).toMatchObject({
          install: "phone",
          install_amount: null,
        });
        expect(await said(placed.id)).toEqual([
          expect.objectContaining({ price: "phone", amount: null }),
        ]);
      });

      it("the shop went over to phone prices meanwhile: the order says that, and no amount", async () => {
        await bands(2500);
        const cartId = await cartWithPackage();
        await check(cartId, 2500);
        for (const p of await packages(cartId)) expect(p.install_amount).toBe(2500);
        await setInstallation({ pricing: "phone" });
        await check(cartId, 2500);
        const placed = await order(cartId);
        expect(await said(placed.id)).toEqual([
          expect.objectContaining({ price: "phone", amount: null }),
        ]);
      });

      it("not worked out: no amount, and the order goes through; an open payment stays", async () => {
        await bands(2500);
        const cartId = await cartWithPackage();
        await check(cartId, 2500);
        await startPayment(cartId);
        await container.resolve(Modules.CART).updateLineItems(
          (await read(cartId)).items.map((l) => ({
            id: l.id,
            metadata: { package: { ...l.metadata!.package!, edit: "bm90IGEgc3RhdGU" } },
          })),
        );
        await check(cartId, 2500);
        const after = await read(cartId);
        for (const l of after.items) expect(l.metadata!.package!.install_amount).toBeNull();
        expect(after.payment_collection?.payment_sessions).toEqual([
          expect.objectContaining({ status: "pending", amount: after.total }),
        ]);
        const placed = await order(cartId);
        expect(await said(placed.id)).toEqual([
          expect.objectContaining({ price: "paid_there", amount: null }),
        ]);
      });
    });
  },
});
