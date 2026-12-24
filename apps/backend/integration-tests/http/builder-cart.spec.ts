import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import PDFDocument from "pdfkit";
import { formatPrice } from "../../src/lib/email/format";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedStore } from "../../src/lib/seed-store";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { resetBuilderCache } from "../../src/lib/builder";
import { seedBuilderCatalogue, setPackageBuilderSwitch } from "../helpers/builder";
import { loadAllClients } from "../helpers/clients";

jest.setTimeout(180 * 1000);

// A builder package in the cart (#594, #203): added priced by the server as one group, removed
// as a whole, its lines never changed alone. The builder is switched on for this backend only
// (the client loader returns the real client with the flag set), as in builder-routes.spec.ts.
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

type Line = {
  id: string;
  variant_id: string | null;
  quantity: number;
  unit_price: number;
  is_custom_price?: boolean;
  metadata?: { package?: { id: string; role: string; install?: string } } | null;
};

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("builder package in the cart (#594)", () => {
      let headers: Record<string, string>;
      let regionId: string;
      let locationId: string;
      let variant: Record<string, string>;

      beforeEach(async () => {
        resetRateLimits();
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        headers = { "x-publishable-api-key": seeded.publishableKey };
        regionId = seeded.regionId;
        locationId = seeded.locationIds[0]!;
        variant = await seedBuilderCatalogue(container, seeded.salesChannelId);
      });

      const newCart = async (items: { variant_id: string; quantity: number }[] = []) =>
        (await api.post("/store/carts", { region_id: regionId, items }, { headers, ...ok })).data
          .cart.id as string;
      const lines = async (cartId: string) =>
        (await api.get(`/store/carts/${cartId}`, { headers, ...ok })).data.cart.items as Line[];
      const addQuick = (cartId: string, extra: Record<string, unknown> = {}) =>
        api.post(
          `/store/carts/${cartId}/packages`,
          {
            source: {
              kind: "quick",
              request: { place: "home", indoor: 2, outdoor: 0 },
            },
            ...extra,
          },
          { headers, ...ok },
        );
      const pkg = (l: Line) => l.metadata?.package as Record<string, unknown> | undefined;
      /** How installation is priced, whichever preset the first client seeds. */
      const setPricing = async (pricing: "bands" | "phone") => {
        const settings = getContainer().resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        const [row] = await settings.listShopSettings({ key: "builder" });
        const value = row!.value as { installation: Record<string, unknown> };
        await settings.updateShopSettings({
          id: row!.id,
          value: { ...value, installation: { ...value.installation, pricing } },
        });
      };

      it("adds the parts as one group at Medusa's prices, with no installation line", async () => {
        await setPricing("bands");
        const cartId = await newCart();
        const res = await addQuick(cartId);
        expect(`${res.status} ${JSON.stringify(res.data).slice(0, 300)}`).toMatch(/^200 /);
        const id = res.data.package_id as string;
        const items = await lines(cartId);
        expect(items.every((l) => l.metadata?.package?.id === id)).toBe(true);
        const byRole = Object.fromEntries(items.map((l) => [l.metadata!.package!.role, l]));
        expect(byRole.camera).toMatchObject({
          variant_id: variant.cam,
          quantity: 2,
          unit_price: 1450,
        });
        expect(byRole.recorder).toMatchObject({ variant_id: variant.xvr, unit_price: 3300 });
        expect(byRole.disk).toMatchObject({ variant_id: variant.disk });
        expect(byRole.balun).toMatchObject({ variant_id: variant.balun, quantity: 4 });
        // Parts are priced by Medusa (so only Promotions can discount them). The installation is
        // never a line, even with a band price: the cart total is the parts' live prices only
        // (owner, 16 Dec, #1328); the metadata says how it is priced.
        for (const l of items) expect(l.is_custom_price).toBeFalsy();
        expect(byRole.installation).toBeUndefined();
        expect(items.every((l) => l.variant_id)).toBe(true);
        expect(items[0]!.metadata!.package).toMatchObject({ install: "band" });
        // The name and the edit link are made by the server, never sent by the shopper.
        expect(pkg(items[0]!)!.label).toEqual({
          en: "CCTV package · Home / flat · 2 cameras",
          bn: "সিসিটিভি প্যাকেজ · বাসা / ফ্ল্যাট · 2টি ক্যামেরা",
        });
        const state = JSON.parse(Buffer.from(String(pkg(items[0]!)!.edit), "base64url").toString());
        expect(state).toMatchObject({
          step: 7,
          replace: id,
          picks: { recorder: { variant_id: variant.xvr, quantity: 1 } },
        });
      });

      // The cart's "Download PDF quote" link (#1564) carries the stored `edit` state; the quote
      // route prices it again with the engine. The parts it prices are the cart's lines (#1596).
      it.each(["bands", "phone"] as const)(
        "installation priced by %s: the stored edit state, priced again, gives the cart's parts",
        async (pricing) => {
          await setPricing(pricing);

          const cartId = await newCart();
          expect((await addQuick(cartId)).status).toBe(200);
          const items = await lines(cartId);
          const cartTotal = items.reduce((n, l) => n + l.unit_price * l.quantity, 0);
          expect(cartTotal).toBeGreaterThan(0);
          expect(pkg(items[0]!)!.install).toBe(pricing === "phone" ? "phone" : "band");

          // The stored state is a valid request as it is: an answer that was not asked is left
          // out, never null (issue 1612), so any reader can post it without cleaning it first.
          const state = JSON.parse(
            Buffer.from(String(pkg(items[0]!)!.edit), "base64url").toString(),
          ) as { answers: Record<string, unknown>; picks: Record<string, unknown> };
          expect(Object.values(state.answers)).not.toContain(null);
          const request = { answers: state.answers, picks: state.picks };

          const priced = await api.post("/store/builder/cctv/evaluate", request, {
            headers,
            ...ok,
          });
          expect(`${priced.status} ${JSON.stringify(priced.data).slice(0, 300)}`).toMatch(/^200 /);
          expect(priced.data.status).toBe("ok");
          const part = (l: { variant_id: string | null; quantity: number }) =>
            `${l.variant_id} x${l.quantity}`;
          expect((priced.data.lines as Line[]).map(part).sort()).toEqual(items.map(part).sort());
          expect(priced.data.totals.items).toBe(cartTotal);
          // The cart's group total is the parts only (#1328). So is the quote's total when the
          // installation is confirmed over the phone; with bands the quote adds the band's price.
          const band = priced.data.installation.amount as number | null;
          if (pricing === "phone") {
            expect(priced.data.totals).toMatchObject({ installation: null, total: cartTotal });
          } else {
            expect(band).toBeGreaterThan(0);
            expect(priced.data.totals).toMatchObject({
              installation: band,
              total: cartTotal + band!,
            });
          }

          const text = jest.spyOn(PDFDocument.prototype, "text");
          let drawn: string;
          try {
            const pdf = await api.post(
              "/store/builder/cctv/quote",
              { request, locale: "en" },
              { headers, responseType: "arraybuffer", ...ok },
            );
            drawn = text.mock.calls.map((c) => String(c[0])).join("");
            expect(pdf.status).toBe(200);
            expect(pdf.headers["content-type"]).toBe("application/pdf");
          } finally {
            text.mockRestore();
          }
          expect(drawn).toContain(`Parts subtotal${formatPrice(cartTotal)}`);
          expect(drawn).toContain(`Total${formatPrice(cartTotal + (band ?? 0))}`);
        },
      );

      it("a package line is never merged with the same product bought on its own", async () => {
        const cartId = await newCart([{ variant_id: variant.cam!, quantity: 1 }]);
        await addQuick(cartId);
        const cams = (await lines(cartId)).filter((l) => l.variant_id === variant.cam);
        expect(cams.map((l) => [l.quantity, !!l.metadata?.package])).toEqual(
          expect.arrayContaining([
            [1, false],
            [2, true],
          ]),
        );
      });

      it("removing the package removes all its lines and nothing else", async () => {
        const cartId = await newCart([{ variant_id: variant.cam!, quantity: 1 }]);
        const id = (await addQuick(cartId)).data.package_id;
        const del = await api.delete(`/store/carts/${cartId}/packages/${id}`, { headers, ...ok });
        expect(del.status).toBe(200);
        const left = await lines(cartId);
        expect(left).toHaveLength(1);
        expect(left[0]).toMatchObject({ variant_id: variant.cam, quantity: 1 });
        expect(left[0]!.metadata?.package).toBeUndefined();
        const again = await api.delete(`/store/carts/${cartId}/packages/${id}`, { headers, ...ok });
        expect(again.status).toBe(404);
      });

      it("a package's line cannot be changed or removed on its own", async () => {
        const cartId = await newCart();
        await addQuick(cartId);
        const items = await lines(cartId);
        const recorder = items.find((l) => l.metadata?.package?.role === "recorder")!;
        const camera = items.find((l) => l.metadata?.package?.role === "camera")!;
        const del = await api.delete(`/store/carts/${cartId}/line-items/${recorder.id}`, {
          headers,
          ...ok,
        });
        expect(del.status).toBe(400);
        const more = await api.post(
          `/store/carts/${cartId}/line-items/${camera.id}`,
          { quantity: 3 },
          { headers, ...ok },
        );
        expect(more.status).toBe(400);
        expect(await lines(cartId)).toHaveLength(items.length);
      });

      it("a shopper cannot make an ordinary line look like a package's", async () => {
        const cartId = await newCart();
        const res = await api.post(
          `/store/carts/${cartId}/line-items`,
          {
            variant_id: variant.cam,
            quantity: 1,
            metadata: { package: { id: "pkg_0123456789abcdef", role: "camera" }, gift: "x" },
          },
          { headers, ...ok },
        );
        expect(res.status).toBe(200);
        const [line] = await lines(cartId);
        expect(line!.metadata?.package).toBeUndefined();
      });

      it("Edit in builder then Add replaces the package instead of adding a second", async () => {
        const cartId = await newCart([{ variant_id: variant.cam!, quantity: 1 }]);
        const first = (await addQuick(cartId)).data.package_id as string;
        const res = await addQuick(cartId, { replace: first });
        expect(res.status).toBe(200);
        const second = res.data.package_id as string;
        const ids = new Set((await lines(cartId)).map((l) => pkg(l)?.id ?? "plain"));
        expect([...ids].sort()).toEqual(["plain", second].sort());
        // A package of another cart (or none) is not touched; the add still works.
        const other = await addQuick(cartId, { replace: "pkg_0000000000000000" });
        expect(other.status).toBe(200);
        expect(await addQuick(cartId, { replace: "not-a-package" })).toMatchObject({ status: 400 });
      });

      it("the package and the same product on its own share one stock (issue 1775)", async () => {
        const container = getContainer();
        const [item] = await container
          .resolve(Modules.INVENTORY)
          .createInventoryItems([{ sku: "CAM-STOCK" }]);
        await container
          .resolve(Modules.INVENTORY)
          .createInventoryLevels([
            { inventory_item_id: item!.id, location_id: locationId, stocked_quantity: 3 },
          ]);
        await container.resolve(Modules.PRODUCT).updateProductVariants(variant.cam!, {
          manage_inventory: true,
        });
        await container.resolve(ContainerRegistrationKeys.LINK).create({
          [Modules.PRODUCT]: { variant_id: variant.cam! },
          [Modules.INVENTORY]: { inventory_item_id: item!.id },
          data: { required_quantity: 1 },
        });
        resetBuilderCache();

        // The package has 2 of these cameras. 2 more do not fit, whichever comes first.
        const full = await newCart([{ variant_id: variant.cam!, quantity: 2 }]);
        const refused = await addQuick(full);
        expect([refused.status, refused.data.message]).toEqual([
          400,
          expect.stringContaining("required inventory"),
        ]);
        expect(await lines(full)).toHaveLength(1);

        const cartId = await newCart([{ variant_id: variant.cam!, quantity: 1 }]);
        const first = (await addQuick(cartId)).data.package_id as string;
        const more = { variant_id: variant.cam, quantity: 1 };
        const loose = await api.post(`/store/carts/${cartId}/line-items`, more, {
          headers,
          ...ok,
        });
        expect(loose.status).toBe(400);
        // Editing the package: the new one is added before the old one goes, and still fits.
        const edited = await addQuick(cartId, { replace: first });
        expect(edited.status).toBe(200);
        const cams = (await lines(cartId)).filter((l) => l.variant_id === variant.cam);
        expect(cams.map((l) => l.quantity).sort()).toEqual([1, 2]);
        // Without `replace` it is a second package.
        expect((await addQuick(cartId)).status).toBe(400);
      });

      it("no route lets a shopper tag a line as a package's", async () => {
        const forged = { package: { id: "pkg_0123456789abcdef", role: "camera" }, gift: "x" };
        // On cart create.
        const created = await api.post(
          "/store/carts",
          {
            region_id: regionId,
            items: [{ variant_id: variant.cam, quantity: 1, metadata: forged }],
          },
          { headers, ...ok },
        );
        expect(created.status).toBe(200);
        const [made] = await lines(created.data.cart.id);
        expect(made!.metadata?.package).toBeUndefined();
        // On updating an ordinary line.
        const cartId = await newCart([{ variant_id: variant.cam!, quantity: 1 }]);
        const [plain] = await lines(cartId);
        const upd = await api.post(
          `/store/carts/${cartId}/line-items/${plain!.id}`,
          { quantity: 2, metadata: forged },
          { headers, ...ok },
        );
        expect(upd.status).toBe(200);
        const [after] = await lines(cartId);
        expect(after!.metadata?.package).toBeUndefined();
        // And so it can still be changed and removed on its own.
        const del = await api.delete(`/store/carts/${cartId}/line-items/${plain!.id}`, {
          headers,
          ...ok,
        });
        expect(del.status).toBe(200);
      });

      it("with the builder switched off, a cart can still drop its package (but not add one)", async () => {
        const cartId = await newCart();
        const id = (await addQuick(cartId)).data.package_id as string;
        await setPackageBuilderSwitch(getContainer(), false);
        expect((await addQuick(cartId)).status).toBe(404);
        const del = await api.delete(`/store/carts/${cartId}/packages/${id}`, { headers, ...ok });
        expect(del.status).toBe(200);
        expect(await lines(cartId)).toHaveLength(0);
      });

      it("a package discount comes from a Medusa promotion, on the parts' own prices", async () => {
        await getContainer()
          .resolve(Modules.PROMOTION)
          .createPromotions({
            code: "PKG10",
            type: "standard",
            status: "active",
            is_automatic: false,
            application_method: {
              type: "percentage",
              target_type: "order",
              allocation: "across",
              value: 10,
              currency_code: "bdt",
            },
          });
        const cartId = await newCart();
        await addQuick(cartId);
        const before = await lines(cartId);
        const items = before.reduce((s, l) => s + l.unit_price * l.quantity, 0);
        const res = await api.post(
          `/store/carts/${cartId}/coupon`,
          { code: "PKG10" },
          { headers, ...ok },
        );
        expect(`${res.status} ${JSON.stringify(res.data).slice(0, 200)}`).toMatch(/^200 /);
        const { cart } = (
          await api.get(`/store/carts/${cartId}?fields=+item_discount_total`, { headers, ...ok })
        ).data;
        expect(cart.item_discount_total).toBe(Math.round(items * 0.1));
        // The parts keep their prices; the promotion is the only discount.
        expect((cart.items as Line[]).map((l) => l.unit_price).sort()).toEqual(
          before.map((l) => l.unit_price).sort(),
        );
      });

      it("a package that is not complete is refused with its checks, and nothing is added", async () => {
        const cartId = await newCart();
        const res = await api.post(
          `/store/carts/${cartId}/packages`,
          {
            source: {
              kind: "evaluate",
              request: { answers: { place: "home", cameras: { indoor: 9, outdoor: 0 } } },
            },
          },
          { headers, ...ok },
        );
        expect(res.status).toBe(409);
        expect(res.data).toMatchObject({ code: "package_not_ready", status: "incomplete" });
        expect(res.data.checks.length).toBeGreaterThan(0);
        expect(await lines(cartId)).toHaveLength(0);
      });

      it("a bad body is a 400", async () => {
        const cartId = await newCart();
        const res = await api.post(
          `/store/carts/${cartId}/packages`,
          {
            source: { kind: "quick", request: { place: "home", indoor: 2 } },
            label: { en: "x", bn: "x" },
            price: 1,
          },
          { headers, ...ok },
        );
        expect(res.status).toBe(400);
      });
    });
  },
});
