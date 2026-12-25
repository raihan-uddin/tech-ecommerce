import type { SecurityResult } from "@technova/clients/builder-security" with {
  "resolution-mode": "import",
};
import { quoteData, renderQuote } from "../quote";
import { SecurityQuoteBody } from "../security";
import { shareFingerprint } from "../share";

// The PDF quotation of a Security package (issue 609): the same page as the CCTV one, a lock that
// is only asked for without a price, and every warning about the door in the words of its checks.

const said = (en: string) => ({ en, bn: `${en} (bn)` });
const result = {
  builder: "security",
  status: "ok",
  lines: [
    {
      role: "terminal",
      product_id: "prod_1",
      variant_id: "variant_1",
      title: "Face Terminal",
      sku: null,
      quantity: 1,
      unit_price: 9000,
      total: 9000,
    },
  ],
  requested: [
    {
      role: "lock",
      product_id: "prod_2",
      variant_id: "variant_2",
      title: "Magnetic Lock",
      quantity: 1,
      reason: said("Out of stock"),
    },
  ],
  checks: [
    { id: "lock", level: "ok", message: said("Fits") },
    { id: "backup_power", level: "warn", message: said("Opens in a power cut") },
    { id: "requested", level: "warn", message: said("Magnetic Lock: Out of stock") },
    { id: "margin", level: "warn", message: said("Staff only") },
    { id: "price_changed", level: "warn", message: said("Moved") },
    { id: "outside_dhaka", level: "warn", message: said("Travel") },
  ],
  swaps: [],
  installation: { mode: "phone", amount: null, quoted_separately: [] },
  totals: { currency: "BDT", items: 9000, installation: null, total: 9000 },
  actions: [],
  quote: { priced_at: "2026-12-25T06:00:00.000Z", note: said("Confirmed when you order") },
} as unknown as SecurityResult;

const body = (locale: "en" | "bn") =>
  SecurityQuoteBody.parse({
    request: {
      answers: {
        place: "office",
        purpose: "access",
        doors: [{ type: "wooden", count: 1 }],
        escape_door: false,
      },
    },
    locale,
  });
const SHOP = "https://shop.example";

describe("Security package quotation", () => {
  it("a requested lock is a row without a price and in no total", () => {
    const q = quoteData(result, body("en"), null, SHOP);
    expect(q.label).toBe("Door access package · Office · 1 door");
    expect(q.rows[1]).toEqual({ title: "Magnetic Lock", quantity: 1, unit: null, amount: null });
    expect(q.total).toBe(9000);
  });

  it.each(["en", "bn"] as const)("prints every warning about the package (%s)", (locale) => {
    const q = quoteData(result, body(locale), null, SHOP);
    const expected = [said("Opens in a power cut"), said("Magnetic Lock: Out of stock")];
    expect(q.warnings).toEqual(expected.map((m) => m[locale]));
  });

  it("the link without a share code opens the package with the door question unanswered", () => {
    const link = new URL(quoteData(result, body("bn"), null, SHOP).link);
    expect(link.pathname).toBe("/bn/package-builder/security");
    const state = JSON.parse(Buffer.from(link.searchParams.get("p")!, "base64url").toString());
    expect(state).toMatchObject({ builder: "security", answers: { purpose: "access" } });
    expect(state.answers).not.toHaveProperty("escape_door");
  });

  it("installation per door is a row and in the total", () => {
    const priced = {
      ...result,
      installation: { mode: "per_door", amount: 1500, quoted_separately: [said("Travel")] },
      totals: { ...result.totals, installation: 1500, total: 10500 },
    } as SecurityResult;
    const q = quoteData(priced, body("en"), null, SHOP);
    expect(q.rows.at(-1)).toMatchObject({ amount: 1500 });
    expect(q.total).toBe(10500);
    expect(q.terms).toContain("Travel");
  });

  it("draws the PDF", async () => {
    const pdf = await renderQuote(quoteData(result, body("bn"), null, SHOP), "bn", null as never);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  });
});

describe("shared link fingerprint", () => {
  it("a CCTV package keeps the print it had before the builders were told apart", () => {
    // sha256 of `[{"answers":{}},[],1]`, the form links made before issue 609 have.
    expect(shareFingerprint({ answers: {} }, [], 1)).toBe(
      "df6ca487620abf0843eb212cb586f0ed59bc7274f9f083bca6f3be05b0e9f664",
    );
    expect(shareFingerprint({ answers: {} }, [], 1, "security")).not.toBe(
      shareFingerprint({ answers: {} }, [], 1),
    );
  });
});
