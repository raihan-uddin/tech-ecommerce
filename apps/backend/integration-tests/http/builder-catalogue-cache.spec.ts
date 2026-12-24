import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { updateProductVariantsWorkflow } from "@medusajs/medusa/core-flows";
import { CATALOGUE_MAX_AGE_MS, CATALOGUE_MIN_RELOAD_MS } from "../../src/lib/builder";
import { catalogueChanged, catalogueVersion } from "../../src/lib/builder/catalogue-version";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { PRICING_EXTRAS_MODULE } from "../../src/modules/pricing-extras";
import type PricingExtrasModuleService from "../../src/modules/pricing-extras/service";
import { seedStore } from "../../src/lib/seed-store";
import { seedBuilderCatalogue } from "../helpers/builder";
import { loadAllClients } from "../helpers/clients";

jest.setTimeout(180 * 1000);

// The builder catalogue is read once and reused (issue 1582): reading it for every call cost
// about 1.9 s of CPU on production and held up every other request. Switched on as in
// builder-routes.spec.ts.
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
const HOME = { place: "home", indoor: 2, outdoor: 0 };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("package builder catalogue, kept between calls (issue 1582)", () => {
      let store: Record<string, string>;
      let variant: Record<string, string>;
      /** How often the catalogue was read: each read asks for the parts' cost prices once. */
      let costs: jest.SpyInstance;
      const reads = () => costs.mock.calls.length;
      /** The events of the seeding have been handled (each one gives a new stamp). */
      const settled = async () => {
        for (let last = ""; last !== (last = await catalogueVersion());) {
          await new Promise((r) => setTimeout(r, 300));
        }
      };
      const quick = async () => {
        const res = await api.post("/store/builder/cctv/quick-quote", HOME, {
          headers: store,
          ...ok,
        });
        expect(`${res.status} ${JSON.stringify(res.data).slice(0, 200)}`).toMatch(/^200 /);
        return res.data as { lines: { variant_id: string; unit_price: number }[] };
      };
      const cameraPrice = async () =>
        (await quick()).lines.find((l) => l.variant_id === variant.cam)!.unit_price;

      beforeEach(async () => {
        resetRateLimits();
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        store = { "x-publishable-api-key": seeded.publishableKey };
        variant = await seedBuilderCatalogue(container);
        await settled();
        costs = jest.spyOn(
          container.resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE),
          "listVariantCosts",
        );
      });
      afterEach(() => jest.restoreAllMocks());

      it("one read serves every route, and several calls at once", async () => {
        await Promise.all([quick(), quick(), quick()]);
        const evaluated = await api.post(
          "/store/builder/cctv/evaluate",
          { answers: { place: "home", cameras: { indoor: 2, outdoor: 0 } } },
          { headers: store, ...ok },
        );
        expect(evaluated.status).toBe(200);
        expect(reads()).toBe(1);
      });

      it("quick-quotes: several packages in one call and one read, in the order asked", async () => {
        const requests = [HOME, { place: "shop", indoor: 1, outdoor: 0 }];
        const res = await api.post(
          "/store/builder/cctv/quick-quotes",
          { requests },
          { headers: store, ...ok },
        );
        expect(`${res.status} ${JSON.stringify(res.data).slice(0, 200)}`).toMatch(/^200 /);
        expect(
          res.data.results.map((r: { answers: { place: string } }) => r.answers.place),
        ).toEqual(["home", "shop"]);
        expect(res.data.results[0]).toEqual({
          ...(await quick()),
          quote: expect.anything(),
        });
        expect(reads()).toBe(1);
        // Nothing about costs reaches the customer; no more than four at once.
        expect(JSON.stringify(res.data)).not.toMatch(/cost/i);
        const many = await api.post(
          "/store/builder/cctv/quick-quotes",
          { requests: [HOME, HOME, HOME, HOME, HOME] },
          { headers: store, ...ok },
        );
        expect(many.status).toBe(400);
      });

      it("a change is read after at most 20 s; unchanged, the catalogue is kept 10 minutes", async () => {
        const start = Date.now();
        const now = jest.spyOn(Date, "now").mockReturnValue(start);
        expect(await cameraPrice()).toBe(1450);
        expect(reads()).toBe(1);

        // Nothing changed: kept until its greatest age, then read again.
        now.mockReturnValue(start + CATALOGUE_MAX_AGE_MS - 1000);
        await quick();
        expect(reads()).toBe(1);
        now.mockReturnValue(start + CATALOGUE_MAX_AGE_MS + 1000);
        await quick();
        expect(reads()).toBe(2);

        // A price edit announces itself (the subscriber of every catalogue, price and stock event).
        const reloaded = start + CATALOGUE_MAX_AGE_MS + 1000;
        const before = await catalogueVersion();
        await updateProductVariantsWorkflow(getContainer()).run({
          input: {
            selector: { id: variant.cam! },
            update: { prices: [{ currency_code: "bdt", amount: 1600 }] },
          },
        });
        for (let i = 0; i < 100 && (await catalogueVersion()) === before; i++) {
          await new Promise((r) => setTimeout(r, 50));
        }
        expect(await catalogueVersion()).not.toBe(before);
        // Within 20 s of the last read the kept catalogue still answers (a run of orders is one
        // read, not one each); after that the new price shows.
        now.mockReturnValue(reloaded + CATALOGUE_MIN_RELOAD_MS - 1000);
        expect(await cameraPrice()).toBe(1450);
        now.mockReturnValue(reloaded + CATALOGUE_MIN_RELOAD_MS + 1000);
        expect(await cameraPrice()).toBe(1600);
        expect(reads()).toBe(3);
      });

      it("every announced change gives a new stamp", async () => {
        const before = await catalogueVersion();
        catalogueChanged();
        expect(await catalogueVersion()).not.toBe(before);
      });
    });
  },
});
