import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedStore } from "../../src/lib/seed-store";
import { seedBuilderCatalogue } from "../helpers/builder";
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
      let variant: Record<string, string>;

      beforeEach(async () => {
        resetRateLimits();
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        headers = { "x-publishable-api-key": seeded.publishableKey };
        regionId = seeded.regionId;
        variant = await seedBuilderCatalogue(container, seeded.salesChannelId);
      });

      const newCart = async (items: { variant_id: string; quantity: number }[] = []) =>
        (await api.post("/store/carts", { region_id: regionId, items }, { headers, ...ok })).data
          .cart.id as string;
      const lines = async (cartId: string) =>
        (await api.get(`/store/carts/${cartId}`, { headers, ...ok })).data.cart.items as Line[];
      const label = {
        en: "CCTV package · Home · 2 cameras",
        bn: "সিসিটিভি প্যাকেজ · বাসা · ২টি ক্যামেরা",
      };
      const addQuick = (cartId: string) =>
        api.post(
          `/store/carts/${cartId}/packages`,
          {
            source: {
              kind: "quick",
              request: { place: "home", indoor: 2, outdoor: 0 },
            },
            label,
            edit: "eyJwIjoiaG9tZSJ9",
          },
          { headers, ...ok },
        );

      it("adds the parts as one group at Medusa's prices, with no installation line", async () => {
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
      });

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
            metadata: { package: { id: "pkg_fake", role: "camera" }, gift: "x" },
          },
          { headers, ...ok },
        );
        expect(res.status).toBe(200);
        const [line] = await lines(cartId);
        expect(line!.metadata?.package).toBeUndefined();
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
            label,
            edit: "",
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
            label,
            edit: "<x>",
            price: 1,
          },
          { headers, ...ok },
        );
        expect(res.status).toBe(400);
      });
    });
  },
});
