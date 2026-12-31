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
  item_total: 25000,
  shipping_total: 60,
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

/** Every line above the total adds up to it. */
const addsUp = (lines: [string, number, boolean][]) =>
  lines.slice(0, -1).reduce((sum, [, amount]) => sum + amount, 0) === lines.at(-1)![1];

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
      "en",
    );
    expect(inv.items.map((i) => i.title)).toEqual(["First", "Second"]);
  });

  it("has no VAT line without VAT on the order, also when its lines say 0%", () => {
    expect(invoiceOf(order, "delivery", business, "en").vat).toEqual([]);
    const zero = [{ rate: 0, total: 0 }];
    const inv = invoiceOf(
      {
        ...order,
        items: order.items!.map((i) => ({ ...i, tax_lines: zero })),
        shipping_methods: [{ tax_lines: zero }],
      },
      "delivery",
      business,
      "en",
    );
    expect(inv.vat).toEqual([]);
    expect(invoiceTotals(inv, "en").at(-1)).toEqual(["Total", 25060, true]);
  });

  it("shows the VAT saved on the order under the total, one line per rate (issue 2122)", () => {
    const inv = invoiceOf(
      {
        ...order,
        items: order.items!.map((i) => ({ ...i, tax_lines: [{ rate: 7.5, total: 1744.19 }] })),
        shipping_methods: [{ tax_lines: [{ rate: 15, total: 7.83 }] }],
      },
      "delivery",
      business,
      "en",
    );
    expect(invoiceTotals(inv, "en").slice(-3)).toEqual([
      ["Total", 25060, true],
      ["VAT (15%, included in prices)", 7.83, false],
      ["VAT (7.5%, included in prices)", 1744.19, false],
    ]);
    expect(invoiceTotals(inv, "bn").at(-1)![0]).toBe("ভ্যাট (7.5%, দামে অন্তর্ভুক্ত)");
  });

  it("maps the order: items with SKU, payment, address only for delivery", () => {
    const inv = invoiceOf(order, "delivery", business, "en");
    expect(inv.number).toBe(42);
    expect(inv.payment).toBe("cod");
    expect(inv.items).toEqual([
      {
        title: "4MP IP camera DS-2CD1043G2",
        sku: "CAM-001",
        quantity: 2,
        unit_price: 12500,
        total: 25000,
        returned: 0,
        remaining: 2,
        replacement: false,
        to_return: 0,
      },
    ]);
    expect(inv.address).toBe("বাসা 12, রোড 4, Dhaka");
    expect(invoiceOf(order, "pickup", business, "en").address).toBeNull();
    expect(inv.payment_fee).toBeNull();
  });

  it("prints the online-payment fee as a totals line, never as a product (issue 494)", async () => {
    const paid: InvoiceOrder = {
      ...order,
      item_total: 25502,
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
    const inv = invoiceOf(paid, "delivery", business, "en");
    expect(inv.items.map((i) => i.title)).toEqual(["4MP IP camera DS-2CD1043G2"]);
    expect(inv.subtotal).toBe(25000);
    expect(inv.shipping).toBe(60);
    expect(inv.payment_fee).toEqual({ amount: 502, percent: 2 });
    expect(inv.total).toBe(25562);
    for (const locale of ["en", "bn"] as const) {
      expect((await renderInvoices([inv], locale)).subarray(0, 5).toString()).toBe("%PDF-");
    }
  });

  it("without a coupon: no coupon line, and the lines add up to the total", () => {
    const inv = invoiceOf(order, "delivery", business, "en");
    expect([inv.discount, inv.discounts]).toEqual([0, []]);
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
      item_total: 23002,
      item_discount_total: 2500,
      total: 23062,
      promotions: [{ code: "SAVE10", is_automatic: false }],
      items: [
        // Medusa's line `total` is after the coupon; `original_total` is before it.
        {
          ...line,
          original_total: 25000,
          total: 22500,
          adjustments: [{ code: "SAVE10", amount: 2500 }],
        },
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
    const inv = invoiceOf(couponed, "delivery", business, "en");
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

    // The coupon gave 2,000 and an automatic promotion 500: two lines (issue 2045).
    const both = invoiceOf(
      {
        ...couponed,
        promotions: [{ code: "AUTO", is_automatic: true }, ...couponed.promotions!],
        items: [
          {
            ...couponed.items![0]!,
            adjustments: [
              { code: "AUTO", amount: 500 },
              { code: "SAVE10", amount: 2000 },
            ],
          },
          couponed.items![1]!,
        ],
      },
      "delivery",
      business,
      "en",
    );
    expect(invoiceTotals(both, "en").slice(1, 3)).toEqual([
      ["Discount", -500, false],
      ["Coupon (SAVE10)", -2000, false],
    ]);
    expect(invoiceTotals(both, "bn")[1]).toEqual(["ছাড়", -500, false]);
    expect(addsUp(invoiceTotals(both, "en"))).toBe(true);

    // A promotion without a typed code (automatic) is a plain Discount line.
    const automatic = invoiceOf(
      { ...couponed, promotions: [{ code: "AUTO", is_automatic: true }] },
      "delivery",
      business,
      "bn",
    );
    expect(invoiceTotals(automatic, "en")[1]).toEqual(["Discount", -2500, false]);
    expect(invoiceTotals(automatic, "bn")[1]).toEqual(["ছাড়", -2500, false]);
  });
});

describe("invoice after a return (issue 2047)", () => {
  const [line] = order.items!;
  /** As Medusa answers: `quantity` and adjustments as ordered, the amounts on what remains. */
  const afterReturn = (received: number, dismissed: number): InvoiceOrder => {
    const left = 2 - received - dismissed;
    return {
      ...order,
      item_total: 12250 * left,
      item_discount_total: 250 * left,
      total: 12250 * left + 60,
      promotions: [{ code: "FLAT500", is_automatic: false }],
      items: [
        {
          ...line!,
          original_total: 12500 * left,
          total: 12250 * left,
          adjustments: [{ code: "FLAT500", amount: 500 }],
          detail: { return_received_quantity: received, return_dismissed_quantity: dismissed },
        },
      ],
    };
  };

  it.each([
    ["one of two is back", 1, 0, 12250, 12310],
    ["one is back but not put in stock", 0, 1, 12250, 12310],
    ["everything is back", 1, 1, 24500, 60],
  ])("%s: the line is as ordered, and all lines add up", async (_name, got, off, back, total) => {
    const inv = invoiceOf(afterReturn(got, off), "delivery", business, "en");
    expect(inv.items[0]).toMatchObject({
      quantity: 2,
      unit_price: 12500,
      total: 25000,
      returned: got + off,
      remaining: 2 - got - off,
    });
    expect(invoiceTotals(inv, "en")).toEqual([
      ["Subtotal", 25000, false],
      ["Coupon (FLAT500)", -500, false],
      ["Returned items", -back, false],
      ["Delivery charge", 60, false],
      ["Total", total, true],
    ]);
    expect(addsUp(invoiceTotals(inv, "en"))).toBe(true);
    for (const locale of ["en", "bn"] as const) {
      expect((await renderInvoices([inv], locale)).subarray(0, 5).toString()).toBe("%PDF-");
    }
  });

  it.each([
    ["delivery given back after a return", afterReturn(1, 0), 60, 12250],
    ["৳500 given back without a return", afterReturn(0, 0), 500, 24060],
    ["৳1,000 added to the total", afterReturn(1, 0), -1000, 13310],
  ])("%s: an adjustment before the total, and all lines add up", (_name, now, credit, total) => {
    const inv = invoiceOf({ ...now, credit_line_total: credit, total }, "delivery", business, "en");
    const lines = invoiceTotals(inv, "en");
    expect(lines.slice(-2)).toEqual([
      ["Adjustment", -credit, false],
      ["Total", total, true],
    ]);
    expect(addsUp(lines)).toBe(true);
    expect(invoiceTotals(inv, "bn").at(-2)![0]).toBe("সমন্বয়");
  });

  it("after an exchange: what is paid and still to pay, under the total", () => {
    const now = { ...afterReturn(0, 0), total: 12080 };
    const lines = (to_return: number, due: number, locale: "en" | "bn") =>
      invoiceTotals(
        invoiceOf(now, "delivery", business, locale, [], { to_return, paid: 5080, due }),
        locale,
      );
    expect(lines(5000, 2000, "en").slice(-4)).toEqual([
      ["Total", 12080, true],
      ["Items to return", -5000, false],
      ["Paid", 5080, false],
      ["Still to pay", 2000, true],
    ]);
    expect(lines(0, 7000, "bn").slice(-3)).toEqual([
      ["মোট", 12080, true],
      ["পেমেন্ট হয়েছে", 5080, false],
      ["দেওয়া বাকি", 7000, true],
    ]);
  });

  it("no return: no extra line", () => {
    const inv = invoiceOf(afterReturn(0, 0), "delivery", business, "en");
    expect(inv.items[0]).toMatchObject({ total: 25000, returned: 0, remaining: 2 });
    const labels = invoiceTotals(inv, "en").map(([label]) => label);
    expect(labels).not.toContain("Returned items");
    expect(labels).not.toContain("Adjustment");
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
    const inv = invoiceOf(order, "delivery", business, "bn");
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
      await renderInvoices([invoiceOf(order, "delivery", { ...business, legal }, locale)], locale);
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
