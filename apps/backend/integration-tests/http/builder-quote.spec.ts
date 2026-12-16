import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import PDFDocument from "pdfkit";
import { formatPrice } from "../../src/lib/email/format";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedStore } from "../../src/lib/seed-store";
import { seedBuilderCatalogue } from "../helpers/builder";
import { loadAllClients } from "../helpers/clients";

jest.setTimeout(180 * 1000);

// The builder's PDF quotation over HTTP (#597), with `features.packageBuilder` on (as in
// builder-routes.spec.ts). The PDF's Total is the total the builder shows on screen (the
// evaluate answer, #595): the same request, priced again by the server.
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
const request = { answers: { place: "home", cameras: { indoor: 2, outdoor: 0 } } };
const label = { en: "CCTV package · Home · 2 cameras", bn: "সিসিটিভি প্যাকেজ · বাসা · 2টি ক্যামেরা" };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("builder PDF quotation (#597)", () => {
      let headers: Record<string, string>;

      beforeEach(async () => {
        resetRateLimits();
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        headers = { "x-publishable-api-key": seeded.publishableKey };
        await seedBuilderCatalogue(container);
      });

      it.each(["en", "bn"] as const)(
        "%s: an A4 PDF whose Total is the screen's total",
        async (locale) => {
          const screen = await api.post("/store/builder/cctv/evaluate", request, {
            headers,
            ...ok,
          });
          expect(screen.data.status).toBe("ok");
          const text = jest.spyOn(PDFDocument.prototype, "text");
          const res = await api.post(
            "/store/builder/cctv/quote",
            { request, locale, label },
            { headers, responseType: "arraybuffer", ...ok },
          );
          const drawn = text.mock.calls.map((c) => String(c[0])).join("");
          text.mockRestore();
          expect(res.status).toBe(200);
          expect(res.headers["content-type"]).toBe("application/pdf");
          expect(res.headers["cache-control"]).toBe("private, no-store");
          expect(Buffer.from(res.data).subarray(0, 5).toString()).toBe("%PDF-");
          const total = locale === "bn" ? "মোট" : "Total";
          expect(drawn).toContain(`${total}${formatPrice(screen.data.totals.total)}`);
        },
      );

      it("a package that cannot be ordered gets no quote", async () => {
        const res = await api.post(
          "/store/builder/cctv/quote",
          {
            request: { answers: { place: "home", cameras: { indoor: 9, outdoor: 0 } } },
            locale: "en",
            label,
          },
          { headers, ...ok },
        );
        expect(res.status).toBe(409);
        expect(res.data).toMatchObject({ code: "package_not_ready", status: "incomplete" });
      });

      it("prices from the browser are refused, and so is an unknown field", async () => {
        const res = await api.post(
          "/store/builder/cctv/quote",
          { request, locale: "en", label, total: 1 },
          { headers, ...ok },
        );
        expect(res.status).toBe(400);
      });

      it("at most 20 quotes per shopper in 10 minutes", async () => {
        let last = 0;
        for (let i = 0; i < 21; i++) {
          last = (
            await api.post(
              "/store/builder/cctv/quote",
              { request, locale: "en", label },
              { headers, ...ok },
            )
          ).status;
        }
        expect(last).toBe(429);
      });
    });
  },
});
