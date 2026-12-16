import { writeFileSync } from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";
import type { BuildResult } from "@technova/clients/builder" with { "resolution-mode": "import" };
import { formatPrice } from "../../email/format";
import {
  amountInWords,
  loadLogo,
  packageLink,
  QuoteBody,
  quoteData,
  quoteNumber,
  renderQuote,
} from "../quote";

// The builder's PDF quotation (#597, P-10). Owner rules: no validity or price hold, installation
// by phone has no amount and is not in the total, the PDF total is the screen total.

const business = {
  trading_name: { en: "Example Shop", bn: "উদাহরণ শপ" },
  legal_name: "Example Shop Ltd",
  short_name: "Example",
  hotline: "01700000000",
  whatsapp: "01800000000",
  emails: { info: "info@example.com", support: null },
  address: {
    en: { shop: "Shop 1", street: "1 Example Road", city: "Dhaka" },
    bn: { shop: "", street: "", city: "" },
  },
  legal: { trade_licence: "TRAD/1", tin: "123456789012", bin: null, dbid: null },
};

const line = (role: string, i: number, quantity: number, unit_price: number) => ({
  role,
  product_id: `prod_${i}`,
  variant_id: `variant_${i}`,
  title: `Part ${i} (${role})`,
  path: `/part-${i}`,
  thumbnail: null,
  sku: null,
  quantity,
  unit_price,
  total: quantity * unit_price,
  auto: true,
});

const result = (installation: Partial<BuildResult["installation"]> = {}): BuildResult => {
  const lines = [
    line("camera", 1, 2, 1550),
    line("camera", 2, 2, 1950),
    line("recorder", 3, 1, 3350),
    line("disk", 4, 1, 6500),
    line("balun", 5, 8, 80),
  ];
  const items = lines.reduce((s, l) => s + l.total, 0);
  const inst = {
    mode: "band",
    amount: 2000,
    extras: [],
    quoted_separately: [
      { en: "Travel outside Dhaka is quoted separately.", bn: "ঢাকার বাইরে যাতায়াত খরচ আলাদা।" },
    ],
    ...installation,
  } as BuildResult["installation"];
  return {
    builder: "cctv",
    status: "ok",
    answers: {} as BuildResult["answers"],
    lines: lines as BuildResult["lines"],
    checks: [],
    swaps: [],
    storage: { days_motion: 30 } as BuildResult["storage"],
    installation: inst,
    totals: {
      currency: "BDT",
      items,
      installation: inst.amount,
      total: items + (inst.amount ?? 0),
    },
    survey: { mode: "off", fee: null },
    actions: [],
    quote: {
      priced_at: "2026-12-16T06:00:00.000Z",
      note: {
        en: "Prices and stock are confirmed when you place the order.",
        bn: "অর্ডার করার সময় দাম ও স্টক নিশ্চিত করা হয়।",
      },
    },
  };
};

const body = (locale: "en" | "bn"): QuoteBody =>
  QuoteBody.parse({
    request: { answers: { place: "home", cameras: { indoor: 2, outdoor: 2 } } },
    locale,
    label: { en: "CCTV package · Home · 4 cameras", bn: "সিসিটিভি প্যাকেজ · বাসা · 4টি ক্যামেরা" },
    prepared_for: { name: "Buyer", company: "Buyer Ltd", bin: "000111222" },
  });

const SHOP = "https://shop.example";

describe("amount in words", () => {
  it.each([
    [0, "Zero taka only"],
    [22260, "Twenty-two thousand two hundred sixty taka only"],
    [101, "One hundred one taka only"],
    [150000, "One lakh fifty thousand taka only"],
    [
      12345678,
      "One crore twenty-three lakh forty-five thousand six hundred seventy-eight taka only",
    ],
  ])("%d in English", (n, words) => {
    expect(amountInWords(n, "en")).toBe(words);
  });

  it.each([
    [22260, "বাইশ হাজার দুই শত ষাট টাকা মাত্র"],
    [99, "নিরানব্বই টাকা মাত্র"],
    [150000, "এক লাখ পঞ্চাশ হাজার টাকা মাত্র"],
    [34567, "চৌত্রিশ হাজার পাঁচ শত সাতষট্টি টাকা মাত্র"],
  ])("%d in Bangla", (n, words) => {
    expect(amountInWords(n, "bn")).toBe(words);
  });
});

describe("quote data", () => {
  it("the total is the engine's total: what the builder shows on screen", () => {
    const r = result();
    const q = quoteData(r, body("en"), business, SHOP);
    expect(q.total).toBe(r.totals.total);
    expect(q.totals.at(-1)).toEqual(["Total", r.totals.total, true]);
    expect(q.in_words).toBe(`In words: ${amountInWords(r.totals.total, "en")}.`);
    // Banded installation: a row and a totals line with its amount.
    expect(q.rows.at(-1)).toMatchObject({ title: "Installation & setup", amount: 2000 });
    expect(q.totals).toContainEqual(["Installation", 2000, false]);
  });

  it("installation by phone: no amount, not in the total, the hotline and WhatsApp to call", () => {
    const r = result({ mode: "phone" as never, amount: null });
    const q = quoteData(r, body("en"), business, SHOP);
    const items = r.lines.reduce((s, l) => s + l.total, 0);
    expect(q.total).toBe(items);
    expect(q.rows.at(-1)).toMatchObject({
      title: "Installation: price confirmed over the phone",
      amount: null,
    });
    expect(q.totals).toContainEqual(["Installation", "Confirmed over the phone", false]);
    expect(q.call).toBe(
      "To confirm the installation price: Hotline 01700000000 · WhatsApp 01800000000",
    );
  });

  it("no price promise: the note, no validity or hold, no response time", () => {
    for (const locale of ["en", "bn"] as const) {
      const q = quoteData(result(), body(locale), business, SHOP);
      const all = JSON.stringify(q);
      expect(q.note).toBe(result().quote.note[locale]);
      expect(all).not.toMatch(/valid|hold|within|hours|মেয়াদ|ঘণ্টা/i);
    }
  });

  it("the QR link opens this exact package in the builder, on Review", () => {
    const r = result();
    const link = packageLink(SHOP, "bn", r, body("bn").request);
    const url = new URL(link);
    expect(url.pathname).toBe("/bn/package-builder/cctv");
    const state = JSON.parse(Buffer.from(url.searchParams.get("p")!, "base64url").toString());
    expect(state).toEqual({
      answers: { place: "home", cameras: { indoor: 2, outdoor: 2 } },
      picks: {
        cameras: [
          { variant_id: "variant_1", quantity: 2 },
          { variant_id: "variant_2", quantity: 2 },
        ],
        recorder: { variant_id: "variant_3", quantity: 1 },
        disk: { variant_id: "variant_4", quantity: 1 },
      },
      step: 7,
    });
  });

  it("the number: the shop's prefix, year and month in Dhaka, and a code of the package", () => {
    expect(quoteNumber("TMEBD", result())).toMatch(/^TME-Q-2612-[0-9A-Z]{4}$/);
    expect(quoteNumber("Arvex", result())).toBe(quoteNumber("Arvex", result()));
  });

  it("refuses unknown fields and over-long details", () => {
    const ok = body("en");
    expect(QuoteBody.safeParse({ ...ok, total: 1 }).success).toBe(false);
    expect(QuoteBody.safeParse({ ...ok, prepared_for: { name: "x".repeat(121) } }).success).toBe(
      false,
    );
  });
});

describe("the PDF", () => {
  const clients = path.resolve(__dirname, "../../../../../../clients");

  it.each(["en", "bn"] as const)(
    "%s: an A4 PDF whose Total line is the screen total",
    async (locale) => {
      const spy = jest.spyOn(PDFDocument.prototype, "text");
      for (const [mode, amount] of [
        ["band", 2000],
        ["phone", null],
      ] as const) {
        const r = result({ mode: mode as never, amount });
        const q = quoteData(r, body(locale), business, SHOP);
        const pdf = await renderQuote(q, locale, loadLogo(clients, "arvex", "A"));
        expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
        const joined = spy.mock.calls.map((c) => String(c[0])).join("");
        const label = locale === "bn" ? "মোট" : "Total";
        expect(joined).toContain(`${label}${formatPrice(r.totals.total)}`);
        spy.mockClear();
        // QUOTE_PDF_OUT=<dir>: keep the files for a visual check of the Bangla shaping.
        if (process.env.QUOTE_PDF_OUT) {
          writeFileSync(`${process.env.QUOTE_PDF_OUT}/quote-${locale}-${mode}.pdf`, pdf);
        }
      }
      spy.mockRestore();
    },
  );

  it("a client without a brand folder prints its name instead of a logo", () => {
    expect(loadLogo(clients, "no-such-client", "A")).toBeNull();
    expect(loadLogo(clients, "arvex", "A")).toMatchObject({ width: expect.any(Number) });
  });
});
