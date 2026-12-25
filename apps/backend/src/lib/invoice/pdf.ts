import path from "node:path";
import PDFDocument from "pdfkit";
import { formatDate, formatPrice } from "../email/format";
import type { Locale } from "../email/templates";
import type { InvoiceData, LegalId } from "./data";

/**
 * The invoice as a PDF, EN or বাংলা (#345), drawn with pdfkit (MIT). Words follow
 * docs/l10n/glossary.md; digits are Latin and prices go through formatPrice.
 *
 * Font: Hind Siliguri, the token font for Bangla and ৳, from the same @fontsource package as
 * packages/tokens. That package ships one file per script, so a line is drawn in runs: Bengali
 * characters (and ৳) with the Bengali file, everything else with the Latin file. pdfkit shapes
 * each run with the font's OpenType rules, which is what joins Bangla conjuncts and vowel signs.
 */

const T = {
  en: {
    invoice: "Invoice",
    invoiceNo: "Invoice no.",
    orderNumber: "Order number",
    date: "Date",
    customer: "Customer",
    deliveryMethod: "Delivery method",
    homeDelivery: "Home delivery",
    storePickup: "Store pickup",
    deliveryAddress: "Delivery address",
    paymentMethod: "Payment method",
    cod: "Cash on delivery",
    showroom: "Pay at showroom",
    product: "Product",
    quantity: "Quantity",
    price: "Price",
    total: "Total",
    toReturnValue: "Items to return",
    paid: "Paid",
    due: "Still to pay",
    subtotal: "Subtotal",
    discount: "Discount",
    coupon: (code: string) => `Coupon (${code})`,
    returned: "Returned",
    remaining: "Kept",
    replacement: "Replacement",
    toReturn: "To return",
    returnedItems: "Returned items",
    adjustment: "Adjustment",
    deliveryCharge: "Delivery charge",
    paymentFee: (pct: number) => `Payment fee (${pct}%)`,
    vat: (pct: number) => `VAT (${pct}%)`,
    vatIncluded: (pct: number) => `VAT (${pct}%, included in prices)`,
    hotline: "Hotline",
    tradeLicence: "Trade licence",
    keep: "Please keep this invoice for warranty service.",
  },
  bn: {
    invoice: "ইনভয়েস",
    invoiceNo: "ইনভয়েস নম্বর",
    orderNumber: "অর্ডার নম্বর",
    date: "তারিখ",
    customer: "গ্রাহক",
    deliveryMethod: "ডেলিভারি পদ্ধতি",
    homeDelivery: "হোম ডেলিভারি",
    storePickup: "শোরুম থেকে পিকআপ",
    deliveryAddress: "ডেলিভারির ঠিকানা",
    paymentMethod: "পেমেন্ট পদ্ধতি",
    cod: "ক্যাশ অন ডেলিভারি",
    showroom: "শোরুমে পেমেন্ট",
    product: "পণ্য",
    quantity: "পরিমাণ",
    price: "দাম",
    total: "মোট",
    toReturnValue: "যে পণ্য ফেরত দেবেন",
    paid: "পেমেন্ট হয়েছে",
    due: "দেওয়া বাকি",
    subtotal: "সাবটোটাল",
    discount: "ছাড়",
    coupon: (code: string) => `কুপন (${code})`,
    returned: "ফেরত দিয়েছেন",
    remaining: "রেখেছেন",
    replacement: "রিপ্লেসমেন্ট পণ্য",
    toReturn: "ফেরত দিতে হবে",
    returnedItems: "ফেরত দেওয়া পণ্য",
    adjustment: "সমন্বয়",
    deliveryCharge: "ডেলিভারি চার্জ",
    paymentFee: (pct: number) => `পেমেন্ট ফি (${pct}%)`,
    vat: (pct: number) => `ভ্যাট (${pct}%)`,
    vatIncluded: (pct: number) => `ভ্যাট (${pct}%, দামে অন্তর্ভুক্ত)`,
    hotline: "হটলাইন",
    tradeLicence: "ট্রেড লাইসেন্স",
    keep: "ওয়ারেন্টি সার্ভিসের জন্য ইনভয়েসটি রেখে দিন।",
  },
} as const;

// The Bengali block (৳ is U+09F3), danda and the joiners; spaces between Bengali words stay in
// the Bengali run.
const BENGALI = /[ঀ-৿।॥‌‍]+(?:\s+[ঀ-৿।॥‌‍]+)*/g;

/** `text` cut into runs by script, in order. Exported for tests. */
export function runs(text: string): { bn: boolean; text: string }[] {
  const out: { bn: boolean; text: string }[] = [];
  let at = 0;
  for (const m of text.matchAll(BENGALI)) {
    if (m.index > at) out.push({ bn: false, text: text.slice(at, m.index) });
    out.push({ bn: true, text: m[0] });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ bn: false, text: text.slice(at) });
  return out;
}

const FONT_DIR = path.join(
  path.dirname(require.resolve("@fontsource/hind-siliguri/package.json")),
  "files",
);
const fontFile = (script: "latin" | "bengali", weight: 400 | 600) =>
  path.join(FONT_DIR, `hind-siliguri-${script}-${weight}-normal.woff`);

export type Doc = InstanceType<typeof PDFDocument>;
export type Style = {
  size?: number;
  bold?: boolean;
  width?: number;
  right?: boolean;
  muted?: boolean;
};

export const MARGIN = 40;
export const BODY = 9.5;

function fontOf(bn: boolean, bold: boolean | undefined) {
  return `${bn ? "bn" : "la"}-${bold ? 600 : 400}`;
}

/** Draws `text` at (x, y) in script runs and returns the y below it. */
export function write(doc: Doc, text: string, x: number, y: number, s: Style = {}): number {
  const parts = runs(text);
  doc.fontSize(s.size ?? BODY).fillOpacity(s.muted ? 0.65 : 1);
  if (!parts.length) return y;
  if (s.right) {
    // One line, ending at x + width: measured run by run (pdfkit cannot right-align runs).
    const widths = parts.map((p) => doc.font(fontOf(p.bn, s.bold)).widthOfString(p.text));
    let at = x + (s.width ?? 0) - widths.reduce((a, b) => a + b, 0);
    parts.forEach((p, i) => {
      doc.font(fontOf(p.bn, s.bold)).text(p.text, at, y, { lineBreak: false });
      at += widths[i]!;
    });
    return y + doc.currentLineHeight(true);
  }
  parts.forEach((p, i) => {
    const options = { width: s.width, continued: i < parts.length - 1, lineGap: 1.5 };
    if (i === 0) doc.font(fontOf(p.bn, s.bold)).text(p.text, x, y, options);
    else doc.font(fontOf(p.bn, s.bold)).text(p.text, options);
  });
  return doc.y;
}

export function rule(doc: Doc, y: number) {
  doc
    .strokeOpacity(0.25)
    .lineWidth(0.7)
    .moveTo(MARGIN, y)
    .lineTo(doc.page.width - MARGIN, y)
    .stroke()
    .strokeOpacity(1);
}

const LEGAL_LABEL: Record<LegalId, (t: (typeof T)[Locale]) => string> = {
  trade_licence: (t) => t.tradeLicence,
  tin: () => "TIN",
  bin: () => "BIN",
  dbid: () => "DBID",
};

/**
 * The totals lines under the items: [label, amount, bold]. Items before the coupon, the coupon
 * (issue 1162), what came back (issue 2047), delivery, the payment fee, VAT only when the shop
 * charges it, an adjustment (`InvoiceData.adjustment`), then the total and, after an
 * exchange (issue 2098), what is paid and still to pay.
 * Exported for tests.
 */
export function invoiceTotals(inv: InvoiceData, locale: Locale): [string, number, boolean][] {
  const t = T[locale];
  const totals: [string, number, boolean][] = [[t.subtotal, inv.subtotal, false]];
  if (inv.discount > 0) {
    totals.push([inv.coupon ? t.coupon(inv.coupon) : t.discount, -inv.discount, false]);
  }
  if (inv.returned > 0) totals.push([t.returnedItems, -inv.returned, false]);
  totals.push([t.deliveryCharge, inv.shipping, false]);
  if (inv.payment_fee) {
    totals.push([t.paymentFee(inv.payment_fee.percent), inv.payment_fee.amount, false]);
  }
  if (inv.vat) {
    const label = inv.vat.included ? t.vatIncluded : t.vat;
    totals.push([label(inv.vat.rate_pct), inv.vat.amount, false]);
  }
  if (inv.adjustment) totals.push([t.adjustment, inv.adjustment, false]);
  totals.push([t.total, inv.total, true]);
  if (inv.money) {
    if (inv.money.to_return > 0) totals.push([t.toReturnValue, -inv.money.to_return, false]);
    totals.push([t.paid, inv.money.paid, false], [t.due, inv.money.due, true]);
  }
  return totals;
}

function drawInvoice(doc: Doc, inv: InvoiceData, locale: Locale) {
  const t = T[locale];
  const full = doc.page.width - MARGIN * 2;
  const half = full / 2 - 10;
  const rightX = MARGIN + full - half;

  // Seller (left) and invoice number, date (right).
  let y = write(doc, inv.seller.name, MARGIN, MARGIN, { size: 15, bold: true, width: half });
  for (const line of [
    inv.seller.legal_name,
    inv.seller.address,
    inv.seller.hotline && `${t.hotline}: ${inv.seller.hotline}`,
    inv.seller.email,
  ]) {
    if (line) y = write(doc, line, MARGIN, y, { width: half, muted: true });
  }
  let ry = write(doc, t.invoice, rightX, MARGIN, {
    size: 18,
    bold: true,
    width: half,
    right: true,
  });
  for (const line of [
    `${t.invoiceNo}: ${inv.number}`,
    `${t.orderNumber}: ${inv.number}`,
    `${t.date}: ${formatDate(inv.date, locale)}`,
  ]) {
    ry = write(doc, line, rightX, ry, { width: half, right: true });
  }
  y = Math.max(y, ry) + 6;
  // No line at all when no legal id is filled in: the rule moves up.
  if (inv.seller.legal.length) {
    y = write(
      doc,
      inv.seller.legal.map((l) => `${LEGAL_LABEL[l.id](t)}: ${l.value}`).join("   ·   "),
      MARGIN,
      y,
      { width: full, muted: true, size: 8.5 },
    );
  }
  rule(doc, y + 6);
  y += 14;

  // Customer (left); delivery and payment (right).
  let cy = write(doc, t.customer, MARGIN, y, { bold: true, width: half });
  for (const line of [inv.customer.name, inv.customer.phone, inv.customer.email]) {
    if (line) cy = write(doc, line, MARGIN, cy, { width: half });
  }
  let dy = write(doc, t.deliveryMethod, rightX, y, { bold: true, width: half });
  dy = write(doc, inv.fulfilment === "pickup" ? t.storePickup : t.homeDelivery, rightX, dy, {
    width: half,
  });
  if (inv.address) {
    dy = write(doc, `${t.deliveryAddress}: ${inv.address}`, rightX, dy, { width: half });
  }
  if (inv.payment !== "other") {
    dy = write(doc, `${t.paymentMethod}: ${t[inv.payment]}`, rightX, dy + 3, { width: half });
  }
  y = Math.max(cy, dy) + 12;

  // Items: # · product (+ SKU) · quantity · price · total.
  const col = { n: 22, qty: 60, price: 80, total: 85 };
  const titleW = full - col.n - col.qty - col.price - col.total - 8;
  const x = {
    n: MARGIN,
    title: MARGIN + col.n,
    qty: MARGIN + full - col.total - col.price - col.qty,
    price: MARGIN + full - col.total - col.price,
    total: MARGIN + full - col.total,
  };
  const row = (
    cells: [string, string, string, string, string],
    bold: boolean,
    notes: string[] = [],
  ) => {
    if (y > doc.page.height - MARGIN - 60) {
      doc.addPage();
      y = MARGIN;
    }
    write(doc, cells[0], x.n, y, { bold });
    let bottom = write(doc, cells[1], x.title, y, { bold, width: titleW });
    for (const note of notes)
      bottom = write(doc, note, x.title, bottom, { width: titleW, muted: true, size: 8 });
    write(doc, cells[2], x.qty, y, { bold, width: col.qty, right: true });
    write(doc, cells[3], x.price, y, { bold, width: col.price, right: true });
    write(doc, cells[4], x.total, y, { bold, width: col.total, right: true });
    y = bottom + 4;
    rule(doc, y);
    y += 5;
  };
  rule(doc, y - 4);
  row(["#", t.product, t.quantity, t.price, t.total], true);
  inv.items.forEach((i, n) =>
    row(
      [String(n + 1), i.title, String(i.quantity), formatPrice(i.unit_price), formatPrice(i.total)],
      false,
      [
        ...(i.sku ? [`SKU: ${i.sku}`] : []),
        ...(i.replacement ? [t.replacement] : []),
        ...(i.to_return > 0 ? [`${t.toReturn}: ${i.to_return}`] : []),
        ...(i.returned > 0
          ? [`${t.returned}: ${i.returned} · ${t.remaining}: ${i.remaining}`]
          : []),
      ],
    ),
  );

  const totals = invoiceTotals(inv, locale);
  if (y > doc.page.height - MARGIN - 30 - totals.length * 16) {
    doc.addPage();
    y = MARGIN;
  }
  y += 4;
  for (const [label, amount, bold] of totals) {
    const size = bold ? 11.5 : BODY;
    write(doc, label, x.qty - 80, y, { bold, size, width: col.qty + col.price + 80, right: true });
    y = write(doc, formatPrice(amount), x.total, y, { bold, size, width: col.total, right: true });
    y += 3;
  }
  write(doc, t.keep, MARGIN, y + 20, { width: full, muted: true });
}

/**
 * An A4 document with the Hind Siliguri fonts registered (Latin and Bengali, 400 and 600) and a
 * promise of its bytes, resolved after `doc.end()`. Shared with the builder quote (#597).
 */
export function newPdf(locale: Locale, title: string): { doc: Doc; done: Promise<Buffer> } {
  const doc = new PDFDocument({
    size: "A4",
    margin: MARGIN,
    autoFirstPage: false,
    lang: locale,
    info: { Title: title },
  });
  for (const weight of [400, 600] as const) {
    doc.registerFont(`la-${weight}`, fontFile("latin", weight));
    doc.registerFont(`bn-${weight}`, fontFile("bengali", weight));
  }
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  return { doc, done };
}

/** One PDF with every invoice, each starting on a new A4 page. */
export function renderInvoices(invoices: InvoiceData[], locale: Locale): Promise<Buffer> {
  const { doc, done } = newPdf(
    locale,
    invoices.map((i) => `${T[locale].invoice} ${i.number}`).join(", "),
  );
  for (const invoice of invoices) {
    doc.addPage();
    drawInvoice(doc, invoice, locale);
  }
  doc.end();
  return done;
}
