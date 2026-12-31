import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedStore } from "../../src/lib/seed-store";
import { seedBuilderCatalogue } from "../helpers/builder";
import { loadAllClients } from "../helpers/clients";

jest.setTimeout(180 * 1000);

// The builder's Store API over HTTP (#551) with `features.packageBuilder` on. Both clients ship
// with it off, so this file switches it on for the backend it boots: the client loader returns
// the real client with the flag set. Nothing in the app code knows about tests.
jest.mock("../../src/lib/client", () => {
  const actual = jest.requireActual("../../src/lib/client");
  // Integration tests run without CLIENT: the first client folder, as the other specs use.
  const [first] = jest.requireActual("../helpers/clients").loadAllClients();
  return {
    ...actual,
    loadClient: async (id?: string) => {
      const c = await actual.loadClient(id || first.id);
      return {
        ...c,
        features: { ...c.features, packageBuilder: true, installation: true },
        // The band price over HTTP, whatever the client's preset; phone mode is in builder.spec.ts.
        builder: { ...c.builder, installationPricing: "bands" },
      };
    },
  };
});

const [client] = loadAllClients();
const ok = { validateStatus: () => true };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("package builder routes, switched on (#551)", () => {
      let store: Record<string, string>;
      let variant: Record<string, string>;

      beforeEach(async () => {
        resetRateLimits();
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        store = { "x-publishable-api-key": seeded.publishableKey };
        variant = await seedBuilderCatalogue(container);
      });

      it("quick quote: a complete, priced package with installation", async () => {
        const res = await api.post(
          "/store/builder/cctv/quick-quote",
          { place: "home", cameras: 2, mount: "indoor" },
          { headers: store, ...ok },
        );
        expect(`${res.status} ${JSON.stringify(res.data).slice(0, 300)}`).toMatch(/^200 /);
        const r = res.data;
        expect(r.status).toBe("ok");
        expect(
          r.lines.map((l: { role: string; variant_id: string }) => [l.role, l.variant_id]),
        ).toEqual(
          expect.arrayContaining([
            ["camera", variant.cam],
            ["recorder", variant.xvr],
            ["disk", variant.disk],
          ]),
        );
        expect(r.installation.mode).toBe("band");
        expect(r.totals.total).toBe(r.totals.items + r.installation.amount);
        expect(r.quote.note.en).toBe("Prices and stock are confirmed when you place the order.");
        // Site surveys are off until staff choose free or paid: nothing promised.
        expect(r.survey).toEqual({ mode: "off", fee: null });
        // Nothing about costs reaches the customer.
        expect(JSON.stringify(r)).not.toMatch(/cost/i);
      });

      it("evaluate with picks: an out-of-stock pick is swapped with a reason", async () => {
        const res = await api.post(
          "/store/builder/cctv/evaluate",
          {
            answers: { place: "home", cameras: { indoor: 2, outdoor: 0 }, target_days: 5 },
            picks: { cameras: [{ variant_id: variant.cheap, quantity: 2 }] },
          },
          { headers: store, ...ok },
        );
        expect(res.status).toBe(200);
        expect(res.data.swaps).toEqual([
          expect.objectContaining({
            role: "camera",
            from: expect.objectContaining({ variant_id: variant.cheap }),
            to: expect.objectContaining({ variant_id: variant.cam, price: 1450 }),
          }),
        ]);
      });

      it("evaluate with seen_prices (what the storefront sends on every change): a changed price is flagged", async () => {
        const answers = { place: "home", cameras: { indoor: 2, outdoor: 0 }, target_days: 5 };
        const first = await api.post(
          "/store/builder/cctv/evaluate",
          { answers },
          { headers: store, ...ok },
        );
        expect(first.status).toBe(200);
        const camera = first.data.lines.find((l: { role: string }) => l.role === "camera");
        const res = await api.post(
          "/store/builder/cctv/evaluate",
          { answers, seen_prices: { [camera.variant_id]: camera.unit_price + 100 } },
          { headers: store, ...ok },
        );
        expect(res.status).toBe(200);
        expect(res.data.checks).toEqual(
          expect.arrayContaining([expect.objectContaining({ id: "price_changed" })]),
        );
      });

      it("options: the out-of-stock camera is listed but disabled", async () => {
        const answers = encodeURIComponent(
          JSON.stringify({ place: "home", cameras: { indoor: 2, outdoor: 0 } }),
        );
        const res = await api.get(`/store/builder/cctv/options/cameras?answers=${answers}`, {
          headers: store,
          ...ok,
        });
        expect(res.status).toBe(200);
        const cheap = res.data.options.find(
          (o: { variant_id: string }) => o.variant_id === variant.cheap,
        );
        expect(cheap).toMatchObject({ disabled: true, disabled_reason: { en: "Out of stock" } });
        expect(
          (
            await api.get(`/store/builder/cctv/options/lasers?answers=${answers}`, {
              headers: store,
              ...ok,
            })
          ).status,
        ).toBe(404);
      });

      it("quick quote with the exact split, an owned recorder and wishes", async () => {
        const res = await api.post(
          "/store/builder/cctv/quick-quote",
          {
            place: "home",
            indoor: 2,
            outdoor: 0,
            has_recorder: true,
            recorder_channels: 4,
            colour_at_night: true,
            priorities: ["quality", "budget"],
          },
          { headers: store, ...ok },
        );
        expect(`${res.status} ${JSON.stringify(res.data).slice(0, 300)}`).toMatch(/^200 /);
        const roles = res.data.lines.map((l: { role: string }) => l.role);
        expect(roles).toContain("camera");
        expect(roles).not.toContain("recorder");
        expect(res.data.checks.map((c: { id: string }) => c.id)).toContain("preference");
        // Neither the split nor cameras + mount: refused.
        const neither = await api.post(
          "/store/builder/cctv/quick-quote",
          { place: "home", cameras: 2 },
          { headers: store, ...ok },
        );
        expect(neither.status).toBe(400);
      });

      it("a bad body or query is a 400", async () => {
        const bad = await api.post(
          "/store/builder/cctv/quick-quote",
          { place: "moon", cameras: 0, mount: "indoor", price: 1 },
          { headers: store, ...ok },
        );
        expect(bad.status).toBe(400);
        const evalBad = await api.post(
          "/store/builder/cctv/evaluate",
          { answers: { place: "home", cameras: { indoor: 2, outdoor: 0 } }, totals: { total: 1 } },
          { headers: store, ...ok },
        );
        expect(evalBad.status).toBe(400);
        const q = await api.get("/store/builder/cctv/options/cameras?answers=not-json", {
          headers: store,
          ...ok,
        });
        expect(q.status).toBe(400);
      });
    });
  },
});
