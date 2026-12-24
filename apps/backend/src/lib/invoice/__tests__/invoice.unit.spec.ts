import { writeFileSync } from "node:fs";
import PDFDocument from "pdfkit";
import { invoiceOf, sellerOf, type BusinessSetting, type InvoiceOrder } from "../data";
import { invoiceTotals, renderInvoices, runs } from "../pdf";

const business: BusinessSetting = {
  trading_name: { en: "Example Shop", bn: "উদাহরণ শপ" },
  legal_name: "Example Shop Ltd",
  short_name: "Example",
  hotline: "01700000000",
  emails: { info: "info@example.com", support: null },
  address: {
    en: { shop: "Shop 1", street: "1 Example Road", city: "Dhaka" },
    bn: { shop: "", street: "", city: "" },
  },
  legal: { trade_licence: null, tin: "123456789012", bin: null, dbid: null },
};

const order: InvoiceOrder = {
  id: "order_1",
  display_id: 42,
  created_at: "2026-12-04T06:00:00.000Z",
  email: "buyer@example.com",
  customer_id: "cus_1",
  item_subtotal: 25000,
  shipping_total: 60,
  tax_total: 0,
  total: 25060,
  items: [
    {
      id: "ordli_1",
      title: "Default",
      product_title: "4MP IP camera DS-2CD1043G2",
      variant_title: "Default",
      variant_sku: "CAM-001",
      quantity: 2,
      unit_price: 12500,
      total: 25000,
    },
  ],
  shipping_address: {
    first_name: "রহিম",
    last_name: "উদ্দিন",
    address_1: "বাসা 12, রোড 4",
    city: "Dhaka",
    phone: "01711111111",
  },
  payment_collections: [{ payment_sessions: [{ provider_id: "pp_system_default" }] }],
};

describe("invoice data", () => {
  it("takes the seller and legal ids from settings; an empty legal id is not listed", () => {
    const seller = sellerOf(business, "en");
    expect(seller.name).toBe("Example Shop");
    expect(seller.legal_name).toBe("Example Shop Ltd");
    expect(seller.address).toBe("Shop 1, 1 Example Road, Dhaka");
    expect(seller.hotline).toBe("01700000000");
    expect(seller.legal).toEqual([{ id: "tin", value: "123456789012" }]);
  });

  it.each([
    ["set", " TRAD/1 ", [{ id: "trade_licence", value: "TRAD/1" }]],
    ["empty", "", []],
    ["whitespace only", " \t ", []],
    ["not entered", null, []],
  ])("trade licence %s: listed only with a value", (_case, trade_licence, expected) => {
    const legal = { trade_licence, tin: null, bin: null, dbid: null };
    expect(sellerOf({ ...business, legal }, "en").legal).toEqual(expected);
    expect(sellerOf({ ...business, legal: { ...legal, bin: "000123" } }, "en").legal).toEqual([
      ...expected,
      { id: "bin", value: "000123" },
    ]);
  });

  it("uses the Bangla trading name on a Bangla invoice and falls back to the English address", () => {
    const seller = sellerOf(business, "bn");
    expect(seller.name).toBe("উদাহরণ শপ");
    expect(seller.address).toBe("Shop 1, 1 Example Road, Dhaka");
  });

  it("lists the lines in the same order every time, however the database returns them", () => {
    const line = order.items![0]!;
    const inv = invoiceOf(
      {
        ...order,
        items: [
          { ...line, id: "ordli_2", product_title: "Second" },
          { ...line, id: "ordli_1", product_title: "First" },
        ],
      },
      "delivery",
      business,
      null,
      "en",
    );
    expect(inv.items.map((i) => i.title)).toEqual(["First", "Second"]);
  });

  it("has no VAT line when the shop's VAT rate is 0", () => {
    const tax = { vat_rate_pct: 0, prices_include_tax: true };
    expect(invoiceOf(order, "delivery", business, tax, "en").vat).toBeNull();
    expect(invoiceOf(order, "delivery", business, null, "en").vat).toBeNull();
  });

  it("has a VAT line when the rate is above 0", () => {
    const inv = invoiceOf(
      { ...order, tax_total: 1875 },
      "delivery",
      business,
      { vat_rate_pct: 7.5, prices_include_tax: true },
      "en",
    );
    expect(inv.vat).toEqual({ rate_pct: 7.5, amount: 1875, included: true });
  });

  it("maps the order: items with SKU, payment, address only for delivery", () => {
    const inv = invoiceOf(order, "delivery", business, null, "en");
    expect(inv.number).toBe(42);
    expect(inv.payment).toBe("cod");
    expect(inv.items).toEqual([
      {
        title: "4MP IP camera DS-2CD1043G2",
        sku: "CAM-001",
        quantity: 2,
        unit_price: 12500,
        total: 25000,
      },
    ]);
    expect(inv.address).toBe("বাসা 12, রোড 4, Dhaka");
    expect(invoiceOf(order, "pickup", business, null, "en").address).toBeNull();
    expect(inv.payment_fee).toBeNull();
  });

  it("prints the online-payment fee as a totals line, never as a product (issue 494)", async () => {
    const paid: InvoiceOrder = {
      ...order,
      item_subtotal: 25502,
      total: 25562,
      items: [
        ...order.items!,
        {
          id: "ordli_2",
          title: "Payment fee",
          quantity: 1,
          unit_price: 502,
          total: 502,
          metadata: { payment_fee: { code: "bkash", percent: 2 } },
        },
      ],
      payment_collections: [{ payment_sessions: [{ provider_id: "pp_bkash_default" }] }],
    };
    const inv = invoiceOf(paid, "delivery", business, null, "en");
    expect(inv.items.map((i) => i.title)).toEqual(["4MP IP camera DS-2CD1043G2"]);
    expect(inv.subtotal).toBe(25000);
    expect(inv.shipping).toBe(60);
    expect(inv.payment_fee).toEqual({ amount: 502, percent: 2 });
    expect(inv.total).toBe(25562);
    for (const locale of ["en", "bn"] as const) {
      expect((await renderInvoices([inv], locale)).subarray(0, 5).toString()).toBe("%PDF-");
    }
  });

  it("a package's installation is a line under the totals and in no amount (issue 2106)", async () => {
    const pkg = (extra: object) => ({
      package: {
        id: "pkg_0123456789abcdef",
        label: {
          en: "CCTV package · Home · 2 cameras",
          bn: "সিসিটিভি প্যাকেজ · বাসা · 2টি ক্যামেরা",
        },
        install: "band",
        ...extra,
      },
    });
    const withPackage = (extra: object): InvoiceOrder => ({
      ...order,
      items: order.items!.map((i) => ({ ...i, metadata: pkg(extra) })),
    });
    const plain = invoiceOf(order, "delivery", business, null, "en");
    const inv = invoiceOf(withPackage({ install_amount: 2600 }), "delivery", business, null, "en");
    expect(inv.installations).toEqual([
      [
        "Installation (CCTV package · Home · 2 cameras)",
        "৳2,600. Pay at installation. Not part of this order.",
      ],
    ]);
    expect({ ...inv, installations: [] }).toEqual(plain);
    expect(invoiceTotals(inv, "en")).toEqual(invoiceTotals(plain, "en"));
    // An order from before the amount was kept, and one without a package: no line, same PDF path.
    const old = invoiceOf(withPackage({}), "delivery", business, null, "bn");
    expect(old.installations).toEqual([]);
    expect(plain.installations).toEqual([]);
    for (const [one, locale] of [
      [inv, "en"],
      [invoiceOf(withPackage({ install_amount: null }), "delivery", business, null, "bn"), "bn"],
      [old, "bn"],
    ] as const) {
      expect((await renderInvoices([one], locale)).subarray(0, 5).toString()).toBe("%PDF-");
    }
  });

  /** The amounts of the lines above the total add up to it. */
  const addsUp = (lines: [string, number, boolean][]) =>
    lines.slice(0, -1).reduce((sum, [, amount]) => sum + amount, 0) === lines.at(-1)![1];

  it("without a coupon: no coupon line, and the lines add up to the total", () => {
    const inv = invoiceOf(order, "delivery", business, null, "en");
    expect([inv.discount, inv.coupon]).toEqual([0, null]);
    expect(invoiceTotals(inv, "en")).toEqual([
      ["Subtotal", 25000, false],
      ["Delivery charge", 60, false],
      ["Total", 25060, true],
    ]);
    expect(addsUp(invoiceTotals(inv, "en"))).toBe(true);
  });

  it("with a coupon: items before it, then Coupon (CODE), delivery, fee and total (issue 1162)", async () => {
    const line = order.items![0]!;
    const couponed: InvoiceOrder = {
      ...order,
      item_subtotal: 25502,
      item_discount_total: 2500,
      total: 23062,
      promotions: [{ code: "SAVE10", is_automatic: false }],
      items: [
        // Medusa's line `total` is after the coupon; `subtotal` is before it.
        { ...line, subtotal: 25000, total: 22500 },
        {
          id: "ordli_2",
          title: "Payment fee",
          quantity: 1,
          unit_price: 502,
          total: 502,
          metadata: { payment_fee: { code: "bkash", percent: 2 } },
        },
      ],
    };
    const inv = invoiceOf(couponed, "delivery", business, null, "en");
    expect(inv.items.map((i) => i.total)).toEqual([25000]);
    expect(inv.items.reduce((sum, i) => sum + i.total, 0)).toBe(inv.subtotal);
    expect(invoiceTotals(inv, "en")).toEqual([
      ["Subtotal", 25000, false],
      ["Coupon (SAVE10)", -2500, false],
      ["Delivery charge", 60, false],
      ["Payment fee (2%)", 502, false],
      ["Total", 23062, true],
    ]);
    expect(addsUp(invoiceTotals(inv, "en"))).toBe(true);
    expect(invoiceTotals(inv, "bn")[1]).toEqual(["কুপন (SAVE10)", -2500, false]);
    for (const locale of ["en", "bn"] as const) {
      expect((await renderInvoices([inv], locale)).subarray(0, 5).toString()).toBe("%PDF-");
    }

    // A promotion without a typed code (automatic) is a plain Discount line.
    const automatic = invoiceOf(
      { ...couponed, promotions: [{ code: "AUTO", is_automatic: true }] },
      "delivery",
      business,
      null,
      "bn",
    );
    expect(automatic.coupon).toBeNull();
    expect(invoiceTotals(automatic, "en")[1]).toEqual(["Discount", -2500, false]);
    expect(invoiceTotals(automatic, "bn")[1]).toEqual(["ছাড়", -2500, false]);
  });
});

describe("invoice PDF", () => {
  it("cuts a line into Bengali and Latin runs (৳ is Bengali, digits are Latin)", () => {
    expect(runs("মোট ৳1,25,000")).toEqual([
      { bn: true, text: "মোট ৳" },
      { bn: false, text: "1,25,000" },
    ]);
    expect(runs("অর্ডার নম্বর: 42")).toEqual([
      { bn: true, text: "অর্ডার নম্বর" },
      { bn: false, text: ": 42" },
    ]);
    expect(runs("Invoice")).toEqual([{ bn: false, text: "Invoice" }]);
    expect(runs("")).toEqual([]);
  });

  it("renders EN and বাংলা PDFs, and 20 invoices in one file", async () => {
    const inv = invoiceOf(order, "delivery", business, null, "bn");
    for (const locale of ["en", "bn"] as const) {
      const pdf = await renderInvoices([inv], locale);
      expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
      // INVOICE_PDF_OUT=<dir>: keep the files for a visual check of the Bangla text.
      if (process.env.INVOICE_PDF_OUT) {
        writeFileSync(`${process.env.INVOICE_PDF_OUT}/invoice-${locale}.pdf`, pdf);
      }
    }
    const many = await renderInvoices(Array(20).fill(inv), "bn");
    expect(many.toString("latin1").match(/\/Type \/Page\b/g)).toHaveLength(20);
  });

  // What the PDF prints for the seller's legal ids (issue 86 decides their values).
  const printed = async (legal: BusinessSetting["legal"], locale: "en" | "bn") => {
    const spy = jest.spyOn(PDFDocument.prototype, "text");
    try {
      await renderInvoices(
        [invoiceOf(order, "delivery", { ...business, legal }, null, locale)],
        locale,
      );
      return spy.mock.calls.map((c) => String(c[0])).join("");
    } finally {
      spy.mockRestore();
    }
  };
  const none = { trade_licence: null, tin: null, bin: null, dbid: null };

  it.each([
    ["en", "Trade licence"],
    ["bn", "ট্রেড লাইসেন্স"],
  ] as const)(
    "%s: a legal id prints only when it has a value, never a dash",
    async (locale, label) => {
      expect(await printed({ ...none, trade_licence: "TRAD/1" }, locale)).toContain("TRAD/1");
      for (const trade_licence of [null, "", "   "]) {
        for (const legal of [
          { ...none, trade_licence },
          { ...none, trade_licence, tin: "123456789012" },
        ]) {
          const text = await printed(legal, locale);
          expect(text).not.toContain(label);
          expect(text).not.toContain("—");
          expect(text.includes("TIN: 123456789012")).toBe(!!legal.tin);
        }
      }
    },
  );
});
