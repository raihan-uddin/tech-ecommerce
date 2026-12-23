import PDFDocument from "pdfkit";
import type { BuildResult } from "@technova/clients/builder" with { "resolution-mode": "import" };
import { formatPrice } from "../../email/format";
import { QuoteBody, quoteData, renderQuote } from "../quote";
import { maskEmail, quoteEmail } from "../quote-email";

// "Email me this quote" (issue 603): the email carries the builder's PDF, and the PDF's total and
// the email's total are the engine's total for the request (what the builder shows on screen).

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { evaluate } = require("@technova/clients/builder-engine") as {
  evaluate: (req: unknown, catalogue: unknown[], ctx: unknown) => BuildResult;
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DEFAULT_BUILDER_SETTINGS } = require("@technova/clients/builder") as {
  DEFAULT_BUILDER_SETTINGS: unknown;
};

const cam = (id: string, price: number) => ({
  product_id: `prod_${id}`,
  variant_id: `var_${id}`,
  title: `4G Camera ${id}`,
  path: `/${id}`,
  thumbnail: null,
  sku: id,
  brand: "Imou",
  price,
  stock: "in",
  available: 20,
  attributes: { signal: "ip", resolution_mp: 3, indoor_outdoor: "outdoor", connection: "4g" },
});
const ctx = {
  settings: DEFAULT_BUILDER_SETTINGS,
  installs: true,
  min_margin_pct: 0,
  now: "2026-12-23T06:00:00.000Z",
};
const answers = { place: "home", cameras: { indoor: 0, outdoor: 2 }, system: "ip" };
const request = { answers, picks: { cameras: [{ variant_id: "var_g4", quantity: 2 }] } };
const store = {
  name: "Example Shop",
  url: "https://shop.example",
  hotline: "01700000000",
  address: null,
  hours: null,
};

describe("quote email (issue 603)", () => {
  it.each(["en", "bn"] as const)(
    "%s: a PDF attachment whose total is the request's total",
    async (locale) => {
      const r = evaluate(request, [cam("g4", 5150)], ctx);
      expect(r.status).toBe("ok");
      const data = quoteData(r, QuoteBody.parse({ request, locale }), null, store.url);
      const spy = jest.spyOn(PDFDocument.prototype, "text");
      const pdf = await renderQuote(data, locale, null);
      const drawn = spy.mock.calls.map((c) => String(c[0])).join("");
      spy.mockRestore();

      const msg = quoteEmail("shopper@example.test", data, pdf, locale, store);
      expect(msg.to).toEqual([{ email: "shopper@example.test" }]);
      expect(msg.attachments).toHaveLength(1);
      const file = msg.attachments![0]!;
      expect(file.name).toBe(`${data.number}.pdf`);
      expect(file.content.subarray(0, 5).toString()).toBe("%PDF-");
      expect(file.content.equals(pdf)).toBe(true);

      const total = formatPrice(r.totals.total);
      expect(drawn).toContain(total.replace("৳", ""));
      expect(msg.text).toContain(`${locale === "bn" ? "মোট" : "Total"}: ${total}`);
      expect(msg.subject).toContain(data.number);
      expect(msg.text).toContain(
        locale === "bn"
          ? "অর্ডার দেওয়ার সময় দাম ও স্টক নিশ্চিত করা হয়।"
          : "Prices and stock are confirmed when you place the order.",
      );
      expect(msg.text).toContain(data.link);
      // Latin digits only, in both languages.
      expect(msg.text).not.toMatch(/[০-৯]/);
    },
  );

  it("masks the address", () => {
    expect(maskEmail("raihan@gmail.com")).toBe("r…@g…");
    expect(maskEmail("x@y")).toBe("x…@y…");
  });
});
