import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { updateProductVariantsWorkflow } from "@medusajs/medusa/core-flows";
import { resetBuilderCache } from "../../src/lib/builder";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedStore } from "../../src/lib/seed-store";
import { BUILDER_ACCOUNT_MODULE } from "../../src/modules/builder-account";
import type BuilderAccountModuleService from "../../src/modules/builder-account/service";
import { seedBuilderCatalogue, setPackageBuilderSwitch } from "../helpers/builder";
import { loadAllClients } from "../helpers/clients";

jest.setTimeout(180 * 1000);

// Read-only shared package links (issue 600): POST /store/builder/cctv/share stores the package
// with a snapshot of its lines and prices; GET /store/builder/cctv/share/:code prices it again and
// says what changed (a price; a part out of stock, with the engine's swap). The PDF quote's QR
// code opens the link. With `features.packageBuilder` on, as in builder-quote.spec.ts.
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
const SHARE = "/store/builder/cctv/share";
const request = { answers: { place: "home", cameras: { indoor: 2, outdoor: 0 } } };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("shared package links (issue 600)", () => {
      let headers: Record<string, string>;
      let variant: Record<string, string>;

      beforeEach(async () => {
        resetRateLimits();
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        headers = { "x-publishable-api-key": seeded.publishableKey };
        variant = await seedBuilderCatalogue(container);
      });

      const share = (body: unknown = { request }) => api.post(SHARE, body, { headers, ...ok });
      const view = (code: string) => api.get(`${SHARE}/${code}`, { headers, ...ok });
      const setPrice = async (variantId: string, amount: number) => {
        await updateProductVariantsWorkflow(getContainer()).run({
          input: {
            selector: { id: variantId },
            update: { prices: [{ currency_code: "bdt", amount }] },
          },
        });
        resetBuilderCache();
      };

      it("shares a package with an unguessable code; the same package at the same prices keeps it", async () => {
        const first = await share();
        expect(first.status).toBe(201);
        expect(first.data.code).toMatch(/^[A-Za-z0-9_-]{22}$/);
        expect((await share()).data.code).toBe(first.data.code);
        // Prices from the browser are never kept.
        const seen = await share({ request: { ...request, seen_prices: { [variant.cam!]: 1 } } });
        expect(seen.data.code).toBe(first.data.code);

        const res = await view(first.data.code);
        expect(res.status).toBe(200);
        expect(res.headers["cache-control"]).toBe("private, no-store");
        const s = res.data.share;
        expect(s.code).toBe(first.data.code);
        expect(s.label.en).toBe("CCTV package · Home / flat · 2 cameras");
        expect(s.current.status).toBe("ok");
        expect(s.current.total).toBe(s.shared.total);
        expect(s.price_changes).toEqual([]);
        expect(s.stock_flags).toEqual([]);
        expect(s.current.checks.some((c: { id: string }) => c.id === "margin")).toBe(false);
        // Nothing about a shopper, and no cost (no such key anywhere in the answer).
        const text = JSON.stringify(res.data);
        for (const key of ["customer_id", "name", "email", "phone", "cost", "fingerprint"]) {
          expect(text).not.toContain(`"${key}":`);
        }
      });

      it("a price that moved since sharing is named, from and to", async () => {
        const { code } = (await share()).data;
        await setPrice(variant.disk!, 3700);
        const s = (await view(code)).data.share;
        expect(s.price_changes).toEqual([
          { variant_id: variant.disk, title: "SkyHawk 1TB", from: 3500, to: 3700 },
        ]);
        expect(s.current.total).toBe(s.shared.total + 200);
        // A new price is a new snapshot, so a new code.
        expect((await share()).data.code).not.toBe(code);
      });

      it("a part out of stock since sharing is flagged with the engine's swap", async () => {
        const camera = (id: string) => ({ variant_id: id, quantity: 2 });
        const lines = [
          {
            role: "camera",
            variant_id: variant.cheap,
            product_id: "p",
            title: "HDCVI Dome 2MP cheap",
            quantity: 2,
            unit_price: 1300,
            total: 2600,
          },
        ];
        // Shared while the cheaper camera was in stock (it is out of stock in the seed).
        const svc = getContainer().resolve<BuilderAccountModuleService>(BUILDER_ACCOUNT_MODULE);
        await svc.createSharedPackages({
          code: "S".repeat(22),
          fingerprint: "test-600",
          request: { ...request, picks: { cameras: [camera(variant.cheap!)] } },
          total_at_share: 2600,
          lines_at_share: lines as never,
        });
        const s = (await view("S".repeat(22))).data.share;
        expect(s.stock_flags).toEqual([
          expect.objectContaining({
            variant_id: variant.cheap,
            swap: expect.objectContaining({ variant_id: variant.cam }),
          }),
        ]);
        expect(
          s.current.lines.some((l: { variant_id: string }) => l.variant_id === variant.cam),
        ).toBe(true);
      });

      it("an unknown or malformed code is a 404", async () => {
        expect((await view("A".repeat(22))).status).toBe(404);
        expect((await view("not-a-code")).status).toBe(404);
      });

      it("a package that cannot be ordered is not shared; prices from the browser are refused", async () => {
        const res = await share({
          request: { answers: { place: "home", cameras: { indoor: 9, outdoor: 0 } } },
        });
        expect(res.status).toBe(409);
        expect(res.data.code).toBe("package_not_ready");
        expect((await share({ request, total: 1 })).status).toBe(400);
      });

      it("404 while the builder is off", async () => {
        const { code } = (await share()).data;
        await setPackageBuilderSwitch(getContainer(), false);
        expect((await view(code)).status).toBe(404);
        expect((await share()).status).toBe(404);
      });

      it("at most 20 new links per shopper in 10 minutes", async () => {
        let last = 0;
        for (let i = 0; i < 21; i++) last = (await share()).status;
        expect(last).toBe(429);
      });

      it("the PDF quote stores the shared link its QR code opens", async () => {
        const svc = getContainer().resolve<BuilderAccountModuleService>(BUILDER_ACCOUNT_MODULE);
        const res = await api.post(
          "/store/builder/cctv/quote",
          { request, locale: "en" },
          { headers, responseType: "arraybuffer", ...ok },
        );
        expect(res.status).toBe(200);
        const [row] = await svc.listSharedPackages({});
        expect(row).toBeTruthy();
        // Sharing the same package answers the code the quote made: one row, one link.
        expect((await share()).data.code).toBe(row!.code);
        expect(await svc.listSharedPackages({})).toHaveLength(1);
      });
    });
  },
});
