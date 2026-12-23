import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedSettings } from "../../src/lib/settings/seed-settings";
import { seedStore } from "../../src/lib/seed-store";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { seedBuilderCatalogue, setPackageBuilderSwitch } from "../helpers/builder";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

// Issue 566, "Test a build shows the same result as the storefront": the admin's
// POST /admin/builder/cctv/run and the storefront's POST /store/builder/cctv/evaluate, asked the
// same thing on the saved Builder rules, answer the same package. Rules on the screen that are
// not saved yet change the admin's answer only (issue 1593: a draft never becomes the shop's
// catalogue). The builder is switched on for this backend, as in builder-routes.spec.ts (and in
// the theme, as staff do). The client's preset prices installation by phone and the saved rules
// by bands, so a test can tell the two apart.
jest.mock("../../src/lib/client", () => {
  const actual = jest.requireActual("../../src/lib/client");
  const [first] = jest.requireActual("../helpers/clients").loadAllClients();
  return {
    ...actual,
    loadClient: async (id?: string) => {
      const c = await actual.loadClient(id || first.id);
      return {
        ...c,
        features: { ...c.features, packageBuilder: true, installation: true },
        builder: { ...c.builder, installationPricing: "phone" },
      };
    },
  };
});

const [client] = loadAllClients();
const ok = { validateStatus: () => true };

type Result = {
  status: string;
  lines: { role: string; variant_id: string; quantity: number }[];
  checks: { id: string; level: string }[];
  installation: { mode: string; amount: number | null };
  totals: { items: number; installation: number | null; total: number };
  quote: { priced_at?: string };
};

/** The answer without the time it was priced at: the only part two calls may differ in. */
const comparable = (r: Result) => ({ ...r, quote: { ...r.quote, priced_at: undefined } });

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("Test a build and the storefront's builder (issue 566)", () => {
      let store: Record<string, string>;
      let staff: Record<string, string>;
      let variant: Record<string, string>;
      let settings: ShopSettingsModuleService;

      beforeEach(async () => {
        resetRateLimits();
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        await seedRoles(container);
        await seedSettings(container, client!);
        // The seeded theme carries the client's own switch (off): on, as staff set it.
        await setPackageBuilderSwitch(container, true);
        store = { "x-publishable-api-key": seeded.publishableKey };
        staff = (await staffUser(container, "owner")).headers;
        variant = await seedBuilderCatalogue(container);
        settings = container.resolve(SHOP_SETTINGS_MODULE);
        // Installation priced by bands in the saved rules (the preset says phone).
        const [row] = await settings.listShopSettings({ key: "builder" });
        const value = row!.value as { installation: Record<string, unknown> };
        await settings.updateShopSettings({
          id: row!.id,
          value: { ...value, installation: { ...value.installation, pricing: "bands" } },
        });
      });

      const onStore = async (request: object) => {
        const res = await api.post("/store/builder/cctv/evaluate", request, {
          headers: store,
          ...ok,
        });
        expect(`${res.status} ${JSON.stringify(res.data).slice(0, 300)}`).toMatch(/^200 /);
        return res.data as Result;
      };
      const onAdmin = async (request: object, draft?: object) => {
        const res = await api.post(
          "/admin/builder/cctv/run",
          { evaluate: request, ...(draft ? { settings: draft } : {}) },
          { headers: staff, ...ok },
        );
        expect(`${res.status} ${JSON.stringify(res.data).slice(0, 300)}`).toMatch(/^200 /);
        expect(res.data.results).toHaveLength(1);
        return res.data.results[0] as Result;
      };
      const saved = async () => (await settings.getSetting("builder")) as Record<string, never>;
      /**
       * The rules the Builder rules screen holds after loading, which "Test a build" always sends
       * (admin/routes/builder-rules/page.tsx): the saved value, with the client's preset where it
       * has no installation pricing of its own.
       */
      const onScreen = async () => {
        const get = { headers: staff, ...ok };
        const stored = (await api.get("/admin/settings/builder", get)).data.value as {
          installation: { pricing?: string };
        };
        const preset = (await api.get("/admin/builder/status", get)).data.installation_pricing;
        expect(["bands", "phone"]).toContain(preset);
        return {
          ...stored,
          installation: {
            ...stored.installation,
            pricing: stored.installation.pricing ?? preset,
          },
        };
      };
      /** One Quick quote: the installation preview's sample packages, and the hub's. */
      const quick = async (sample: object, draft?: object) => {
        const shop = await api.post("/store/builder/cctv/quick-quote", sample, {
          headers: store,
          ...ok,
        });
        const admin = await api.post(
          "/admin/builder/cctv/run",
          { quick: [sample], ...(draft ? { settings: draft } : {}) },
          { headers: staff, ...ok },
        );
        expect([shop.status, admin.status]).toEqual([200, 200]);
        return { shop: shop.data as Result, admin: admin.data.results[0] as Result };
      };

      const two = { place: "home", cameras: { indoor: 2, outdoor: 0 }, target_days: 5 };
      const requests = (): [string, string, object][] => [
        ["a complete build", "ok", { answers: two }],
        [
          "a build with picks",
          "ok",
          {
            answers: two,
            picks: {
              cameras: [{ variant_id: variant.cam, quantity: 2 }],
              recorder: { variant_id: variant.xvr, quantity: 1 },
              disk: { variant_id: variant.disk, quantity: 1 },
            },
          },
        ],
        // 5 cameras: no recorder in the catalogue has the channels.
        [
          "an incomplete build",
          "incomplete",
          { answers: { place: "home", cameras: { indoor: 5, outdoor: 0 } } },
        ],
        // Two disks picked for a recorder with one bay.
        [
          "a blocked build",
          "blocked",
          { answers: two, picks: { disk: { variant_id: variant.disk, quantity: 2 } } },
        ],
      ];

      it("the saved rules: the admin's answer is the storefront's, for complete, incomplete and blocked builds", async () => {
        for (const [name, status, request] of requests()) {
          const shop = await onStore(request);
          const admin = await onAdmin(request);
          expect([name, shop.status]).toEqual([name, status]);
          expect([name, admin.status]).toEqual([name, status]);
          expect(admin.lines).toEqual(shop.lines);
          expect(admin.checks).toEqual(shop.checks);
          expect(admin.totals).toEqual(shop.totals);
          expect(admin.installation).toEqual(shop.installation);
          // And everything else the screen shows (storage, swaps, actions, survey…).
          expect(comparable(admin)).toEqual(comparable(shop));
          // What the screen really sends: its loaded rules with every request.
          const screen = await onAdmin(request, await onScreen());
          expect([name, comparable(screen)]).toEqual([name, comparable(shop)]);
        }
        expect((await onStore({ answers: two })).installation.mode).toBe("band");
      });

      it("saved rules without an installation pricing: both follow the client's preset", async () => {
        const [row] = await settings.listShopSettings({ key: "builder" });
        const installation = {
          ...(row!.value as { installation: Record<string, unknown> }).installation,
        };
        delete installation.pricing;
        // A new row: an update merges JSON, so it cannot take a key away.
        await settings.deleteShopSettings(row!.id);
        await settings.createShopSettings({
          key: "builder",
          value: { ...(row!.value as object), installation },
        });
        expect((await saved()).installation).not.toHaveProperty("pricing");
        for (const [name, , request] of requests()) {
          const shop = await onStore(request);
          expect([name, comparable(await onAdmin(request))]).toEqual([name, comparable(shop)]);
          expect([name, comparable(await onAdmin(request, await onScreen()))]).toEqual([
            name,
            comparable(shop),
          ]);
        }
        // Bands are the default; the preset (phone) is what both used.
        expect((await onStore({ answers: two })).installation).toMatchObject({
          mode: "phone",
          amount: null,
        });
      });

      it("Quick quote (the installation preview): the admin's answer is the storefront's", async () => {
        for (const sample of [
          { place: "home", indoor: 2, outdoor: 0 },
          { place: "shop", indoor: 6, outdoor: 2 },
        ]) {
          const saved = await quick(sample);
          expect(comparable(saved.admin)).toEqual(comparable(saved.shop));
          const screen = await quick(sample, await onScreen());
          expect(comparable(screen.admin)).toEqual(comparable(screen.shop));
        }
      });

      it("rules not saved yet change the admin's answer only; the storefront's stays, before and after", async () => {
        const request = { answers: two };
        const rules = await saved();
        const before = await onStore(request);
        expect(before.status).toBe("ok");
        expect(before.lines.find((l) => l.role === "balun")).toMatchObject({ quantity: 4 });

        // Other numbers, the same accessories: installation band and baluns per camera.
        const numbers = {
          ...rules,
          balun_units_per_camera: 1,
          installation: {
            ...(rules.installation as object),
            bands: [{ up_to: 1_000_000, price: 777 }],
          },
        };
        const withNumbers = await onAdmin(request, numbers);
        expect(withNumbers.installation).toMatchObject({ mode: "band", amount: 777 });
        expect(withNumbers.lines.find((l) => l.role === "balun")).toMatchObject({ quantity: 2 });
        expect(withNumbers.totals.total).not.toBe(before.totals.total);
        expect(comparable(await onStore(request))).toEqual(comparable(before));

        // Other accessories (another catalogue, issue 1593): no balun product chosen.
        const noBalun = {
          ...rules,
          accessories: { ...(rules.accessories as object), balun: null },
        };
        const withoutBalun = await onAdmin(request, noBalun);
        expect(withoutBalun.lines.some((l) => l.role === "balun")).toBe(false);
        expect(withoutBalun.totals.items).toBe(before.totals.items - 4 * 150);
        expect(withoutBalun.checks).not.toEqual(before.checks);

        // Nothing was saved, and the shop still builds what it built before: twice, so neither
        // the answer nor the kept catalogue came from a draft.
        expect(await saved()).toEqual(rules);
        for (let i = 0; i < 2; i++) {
          expect(comparable(await onStore(request))).toEqual(comparable(before));
        }
        expect(comparable(await onAdmin(request))).toEqual(comparable(before));
      });
    });
  },
});
