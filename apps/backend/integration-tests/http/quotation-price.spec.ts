import type { MedusaContainer } from "@medusajs/framework/types";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { refreshCartItemsWorkflow } from "@medusajs/medusa/core-flows";
import { resetBuilderCache } from "../../src/lib/builder";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, seedStore } from "../../src/lib/seed-store";
import { seedBuilderCatalogue, setPackageBuilderSwitch } from "../helpers/builder";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

// Issue 2054: what a customer accepted in a quotation is what they pay. No automatic discount
// and no coupon lowers those lines; every other product keeps its promotions.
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
const QUOTES = "/store/customers/me/quotations";
const CAM = 1450;
const XVR = 3300;

type Opts = { headers: Record<string, string>; validateStatus: () => boolean };
type Line = { id: string; variant_id: string; quantity: number; discount_total: number };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("the price of an accepted quotation (issue 2054)", () => {
      let container: MedusaContainer;
      let store: Record<string, string>;
      let regionId: string;
      let variant: Record<string, string>;
      let productOf: Record<string, string>;
      let owner: Opts;
      let me: Opts & { id: string };

      const signUp = async (phone: string) => {
        const password = ["quote", "price", "2054"].join("-");
        const { data } = await api.post("/auth/customer/phonepass/register", { phone, password });
        await api.post(
          "/store/customers",
          { email: `${phone}@example.test`, first_name: "Karim" },
          { headers: { ...store, authorization: `Bearer ${data.token as string}` } },
        );
        const login = await api.post("/auth/customer/phonepass", { identifier: phone, password });
        const opts = {
          headers: { ...store, authorization: `Bearer ${login.data.token as string}` },
          ...ok,
        };
        return { ...opts, id: (await api.get("/store/customers/me", opts)).data.customer.id };
      };

      beforeEach(async () => {
        resetRateLimits();
        resetBuilderCache();
        container = getContainer();
        const seeded = await seedStore(container, client!);
        await seedRoles(container);
        store = { "x-publishable-api-key": seeded.publishableKey };
        regionId = seeded.regionId;
        variant = await seedBuilderCatalogue(container, seeded.salesChannelId);
        await setPackageBuilderSwitch(container, true);
        const staff = await staffUser(container, "owner");
        owner = { headers: staff.headers, ...ok };
        me = await signUp("01711062054");
        const { data } = await api.get("/admin/products?fields=id,variants.id&limit=100", owner);
        productOf = Object.fromEntries(
          data.products.flatMap((p: { id: string; variants: { id: string }[] }) =>
            p.variants.map((v) => [v.id, p.id]),
          ),
        );
      });

      const promotion = async (code: string, method: object, more: object = {}) => {
        const res = await api.post(
          "/admin/promotions",
          {
            code,
            type: "standard",
            status: "active",
            is_automatic: true,
            application_method: {
              type: "percentage",
              target_type: "order",
              allocation: "across",
              value: 10,
              currency_code: "bdt",
              ...method,
            },
            ...more,
          },
          owner,
        );
        expect([code, res.status]).toEqual([code, 200]);
      };
      const isProduct = (variantId: string) => ({
        attribute: "items.product.id",
        operator: "in",
        values: [productOf[variantId]],
      });
      const newCart = async () =>
        (await api.post("/store/carts", { region_id: regionId }, me)).data.cart.id as string;
      const read = async (cartId: string) => {
        const { cart } = (
          await api.get(
            `/store/carts/${cartId}?fields=+item_total,+item_discount_total,+items.discount_total`,
            me,
          )
        ).data;
        return cart as { item_total: number; item_discount_total: number; items: Line[] };
      };
      const add = async (cartId: string, variant_id: string, quantity: number) =>
        expect(
          (await api.post(`/store/carts/${cartId}/line-items`, { variant_id, quantity }, me))
            .status,
        ).toBe(200);
      const coupon = async (cartId: string, code: string) =>
        api.post(`/store/carts/${cartId}/coupon`, { code }, me);

      /** 3 cameras and a recorder quoted by staff, accepted into `cartId`. */
      const acceptStaffQuotation = async (cartId: string) => {
        const { data } = await api.post(
          "/admin/quotations",
          {
            customer_id: me.id,
            title: "Office cameras",
            locale: "en",
            lines: [
              { variant_id: variant.cam, quantity: 3 },
              { variant_id: variant.xvr, quantity: 1 },
            ],
          },
          owner,
        );
        const res = await api.post(
          `${QUOTES}/${data.quotation.id}/accept`,
          { cart_id: cartId },
          me,
        );
        expect(res.status).toBe(200);
        return data.quotation.total as number;
      };

      it("staff quotation: no kind of automatic discount comes on top, through to the order", async () => {
        await promotion("ALL10", {});
        await promotion("FIXED300", { type: "fixed", value: 300 });
        await promotion("CAM5", {
          target_type: "items",
          allocation: "each",
          max_quantity: 10,
          value: 5,
          target_rules: [isProduct(variant.cam!)],
        });
        await promotion(
          "CAMXVR",
          {
            target_type: "items",
            allocation: "each",
            max_quantity: 1,
            value: 100,
            apply_to_quantity: 1,
            buy_rules_min_quantity: 1,
            buy_rules: [isProduct(variant.cam!)],
            target_rules: [isProduct(variant.xvr!)],
          },
          { type: "buyget" },
        );
        const cartId = await newCart();
        const total = await acceptStaffQuotation(cartId);
        expect(total).toBe(3 * CAM + XVR);
        expect(await read(cartId)).toMatchObject({ item_total: total, item_discount_total: 0 });

        // Every price in the cart read anew, as before an order (issue 1814): the mark stays.
        await refreshCartItemsWorkflow(container).run({
          input: { cart_id: cartId, force_refresh: true },
        });
        expect(await read(cartId)).toMatchObject({ item_total: total, item_discount_total: 0 });

        // The cart is worked out again at every step of the checkout; the price stays.
        const address = {
          first_name: "Karim",
          address_1: "Road 1",
          city: "Dhaka",
          province: "Dhaka",
          country_code: "bd",
          phone: "01711062054",
        };
        await api.post(`/store/carts/${cartId}`, { shipping_address: address }, me);
        const { data: options } = await api.get(`/store/shipping-options?cart_id=${cartId}`, me);
        await api.post(
          `/store/carts/${cartId}/shipping-methods`,
          { option_id: options.shipping_options.find((o: { amount: number }) => o.amount > 0).id },
          me,
        );
        const { data: paying } = await api.post(
          "/store/payment-collections",
          { cart_id: cartId },
          me,
        );
        await api.post(
          `/store/payment-collections/${paying.payment_collection.id}/payment-sessions`,
          { provider_id: COD_PROVIDER },
          me,
        );
        const done = await api.post(`/store/carts/${cartId}/complete`, {}, me);
        expect(done.data.type).toBe("order");
        const { order } = (
          await api.get(
            `/admin/orders/${done.data.order.id}?fields=id,item_total,item_discount_total`,
            owner,
          )
        ).data;
        expect(order).toMatchObject({ item_total: total, item_discount_total: 0 });
      });

      it("builder quotation: the same; a package added without a quotation keeps its discount", async () => {
        const request = { answers: { place: "home", cameras: { indoor: 2, outdoor: 0 } } };
        const saved = await api.post(
          "/store/customers/me/packages",
          { name: "My shop", request },
          me,
        );
        expect(saved.status).toBe(201);
        const { data } = await api.post(
          `/store/customers/me/packages/${saved.data.package.id}/quote`,
          { locale: "en" },
          me,
        );
        await promotion("ALL10", {});
        const quoted = await newCart();
        const res = await api.post(
          `${QUOTES}/${data.quotation.id}/accept`,
          { cart_id: quoted },
          me,
        );
        expect(res.status).toBe(200);
        expect(await read(quoted)).toMatchObject({
          item_total: data.quotation.subtotal,
          item_discount_total: 0,
        });

        const plain = await newCart();
        const added = await api.post(
          `/store/carts/${plain}/packages`,
          { source: { kind: "evaluate", request } },
          me,
        );
        expect(added.status).toBe(200);
        expect((await read(plain)).item_discount_total).toBe(data.quotation.subtotal / 10);
      });

      it("other products in the same cart keep their promotions, before and after", async () => {
        await promotion("ALL10", {});
        const cartId = await newCart();
        await add(cartId, variant.cam!, 1);
        const total = await acceptStaffQuotation(cartId);
        await add(cartId, variant.cam!, 1); // joins the shopper's own line, not the quoted one
        const cart = await read(cartId);
        const lines = cart.items.map((i) => [i.quantity, Number(i.discount_total)] as const);
        expect(lines.sort((a, b) => a[0] - b[0] || a[1] - b[1])).toEqual([
          [1, 0],
          [2, (2 * CAM) / 10],
          [3, 0],
        ]);
        expect(cart.item_total).toBe(total + 2 * CAM * 0.9);
      });

      it("a cart renewed after the session ended keeps the price, also beside the same product", async () => {
        await promotion("ALL10", {});
        const cartId = await newCart();
        await add(cartId, variant.cam!, 3);
        const total = await acceptStaffQuotation(cartId);
        const old = await read(cartId);
        expect(old.item_total).toBe(total + 3 * CAM * 0.9);

        const { status, data } = await api.post(
          `/store/carts/${cartId}/renew`,
          {},
          { headers: store, ...ok },
        );
        expect(status).toBe(200);
        expect(data).toMatchObject({ skipped: 0, total_changed: false });
        const { cart } = (
          await api.get(`/store/carts/${data.cart_id}?fields=+item_total,+items.discount_total`, {
            headers: store,
            ...ok,
          })
        ).data;
        expect(cart.item_total).toBe(old.item_total);
        // An open page changes the line it showed: quoted stays quoted, the shopper's own its own.
        const discounts = (items: Line[]) =>
          Object.fromEntries(items.map((i) => [i.id, Number(i.discount_total)]));
        const [before, after] = [discounts(old.items), discounts(cart.items)];
        for (const [oldId, newId] of Object.entries(data.lines as Record<string, string>)) {
          expect(after[newId]).toBe(before[oldId]);
        }
        expect(Object.keys(data.lines)).toHaveLength(3);
      });

      it("a coupon: refused with its reason on a quotation alone; on other products it works", async () => {
        await promotion("SAVE10", {}, { is_automatic: false });
        const cartId = await newCart();
        const total = await acceptStaffQuotation(cartId);
        const refused = await coupon(cartId, "SAVE10");
        expect([refused.status, refused.data.code]).toEqual([400, "coupon_quotation"]);
        expect((await read(cartId)).item_total).toBe(total);

        await add(cartId, variant.cam!, 1);
        expect((await coupon(cartId, "SAVE10")).status).toBe(200);
        expect((await read(cartId)).item_total).toBe(total + CAM * 0.9);
      });
    });
  },
});
