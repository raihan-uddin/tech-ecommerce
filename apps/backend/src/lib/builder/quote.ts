import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "@medusajs/framework/zod";
import qrcode from "qrcode-generator";
import SVGtoPDF from "svg-to-pdfkit";
import type { BuildResult, L10n, Picks } from "@technova/clients/builder" with {
  "resolution-mode": "import",
};
import type { SecurityResult } from "@technova/clients/builder-security" with {
  "resolution-mode": "import",
};
import { formatDate, formatPrice } from "../email/format";
import type { Locale } from "../email/templates";
import { sellerOf, type BusinessSetting, type InvoiceData } from "../invoice/data";
import {
  BODY,
  MARGIN,
  newPdf,
  rule,
  write as writeText,
  type Doc,
  type Style,
} from "../invoice/pdf";
import { packageLabel, securityLabel } from "./label";
import { withoutDoorAnswer, type SecurityQuoteBody } from "./security";
import { EvaluateBody } from "./validators";

/**
 * The builder's PDF quotation (#597, Figma P-10 244:13987, spec §2.9), drawn server-side with
 * pdfkit from a fresh engine run: never the browser's prices. Owner rules (15-16 Dec 2026):
 * - a quote is not a price promise: no price hold; it says "Prices and stock are confirmed when
 *   you place the order". A quotation saved to the account (#607) also says "Valid until …": the
 *   days in which Accept works, which prices the package again (owner, 21 Dec);
 * - installation `phone` (#1328): "price confirmed over the phone", no amount, total = parts,
 *   with the shop's hotline and WhatsApp from Settings → Business;
 * - no response-time promise, and no invented warranty terms (glossary: never invent promises).
 * The number is a reference made from the package and the time it was priced, and the QR code
 * opens the package's read-only shared link `/b/{code}` (issue 600), or the builder (`?p=`) when
 * that link could not be made.
 */

/**
 * What the storefront sends: the builder's answers and picks, and the PDF's language. Nothing
 * else is printed from the request: the package's name is made here from the engine's answers
 * (security review); the "prepared for" details wait for #595's form.
 */
export const QuoteBody = z.strictObject({
  request: EvaluateBody,
  locale: z.enum(["en", "bn"]),
});
export type QuoteBody = z.infer<typeof QuoteBody>;

const T = {
  en: {
    quotation: "QUOTATION",
    no: "No.",
    date: "Date",
    from: "FROM",
    hotline: "Hotline",
    tradeLicence: "Trade licence",
    built: "Built with Package Builder · all parts checked for compatibility",
    days: (n: number) => `about ${n} days of recording on motion (estimate)`,
    item: "Item",
    qty: "Qty",
    metre: "m",
    unit: "Unit ৳",
    amount: "Amount ৳",
    installation: "Installation & setup",
    installationPhone: "Installation: price confirmed over the phone",
    phonePrice: "Confirmed over the phone",
    survey: "Installation: quoted after a site survey",
    surveyPrice: "After a site survey",
    call: (lines: string[]) => `To confirm the installation price: ${lines.join(" · ")}`,
    whatsapp: "WhatsApp",
    partsSubtotal: "Parts subtotal",
    installationLabel: "Installation",
    vat: "VAT",
    vatText: "As applicable — shown on invoice",
    total: "Total",
    inWords: (w: string) => `In words: ${w}.`,
    terms: "Terms",
    pleaseNote: "Please note",
    termDate: "The installation date is confirmed after the order.",
    validUntil: (d: string) => `Valid until ${d}.`,
    termEstimate:
      "Recording days are estimates and depend on the scene, motion and camera settings.",
    scan: "Scan to open this package online",
    scanAccount: "Scan to see your quotations online",
    subtotal: "Subtotal",
    items: (n: number) => `${n} ${n === 1 ? "item" : "items"}`,
    priceNote: "Prices and stock are confirmed when you place the order.",
    signature: "Authorised signature",
  },
  bn: {
    quotation: "কোটেশন",
    no: "নম্বর",
    date: "তারিখ",
    from: "প্রেরক",
    hotline: "ফোন",
    tradeLicence: "ট্রেড লাইসেন্স",
    built: "প্যাকেজ বিল্ডারে তৈরি · সব যন্ত্রাংশের মিল যাচাই করা হয়েছে",
    days: (n: number) => `মোশনে প্রায় ${n} দিনের রেকর্ডিং (আনুমানিক)`,
    item: "পণ্য",
    qty: "পরিমাণ",
    metre: "মি.",
    unit: "একক ৳",
    amount: "মোট ৳",
    installation: "ইনস্টলেশন ও সেটআপ",
    installationPhone: "ইনস্টলেশন: দাম ফোনে নিশ্চিত করা হবে",
    phonePrice: "ফোনে নিশ্চিত করা হবে",
    survey: "ইনস্টলেশন: সাইট সার্ভের পর দাম",
    surveyPrice: "সাইট সার্ভের পর",
    call: (lines: string[]) => `ইনস্টলেশনের দাম নিশ্চিত করতে: ${lines.join(" · ")}`,
    whatsapp: "WhatsApp",
    partsSubtotal: "যন্ত্রাংশ মোট",
    installationLabel: "ইনস্টলেশন",
    vat: "ভ্যাট",
    vatText: "প্রযোজ্য হারে — ইনভয়েসে দেখানো হবে",
    total: "মোট",
    inWords: (w: string) => `কথায়: ${w}।`,
    terms: "শর্তাবলি",
    pleaseNote: "লক্ষ্য করুন",
    termDate: "অর্ডারের পর ইনস্টলেশনের তারিখ নিশ্চিত করা হবে।",
    validUntil: (d: string) => `${d} পর্যন্ত বৈধ।`,
    termEstimate: "রেকর্ডিংয়ের দিন আনুমানিক; দৃশ্য, মোশন ও ক্যামেরার সেটিংয়ের ওপর নির্ভর করে।",
    scan: "স্ক্যান করে প্যাকেজটি অনলাইনে খুলুন",
    scanAccount: "স্ক্যান করে আপনার কোটেশনগুলো অনলাইনে দেখুন",
    subtotal: "উপমোট",
    items: (n: number) => `${n}টি পণ্য`,
    priceNote: "অর্ডার দেওয়ার সময় দাম ও স্টক নিশ্চিত করা হয়।",
    signature: "অনুমোদিত স্বাক্ষর",
  },
} as const;

// ---- Amount in words (taka, the South Asian lakh / crore system) -------------------------------

const EN_ONES = [
  "",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
];
const EN_TENS = [
  "",
  "",
  "twenty",
  "thirty",
  "forty",
  "fifty",
  "sixty",
  "seventy",
  "eighty",
  "ninety",
];
const en99 = (n: number) =>
  n < 20 ? EN_ONES[n]! : `${EN_TENS[Math.floor(n / 10)]}${n % 10 ? `-${EN_ONES[n % 10]}` : ""}`;

// 0–99 in Bangla: every number has its own word.
const BN_99 = (
  "শূন্য এক দুই তিন চার পাঁচ ছয় সাত আট নয় দশ এগারো বারো তেরো চৌদ্দ পনেরো ষোলো সতেরো আঠারো উনিশ " +
  "বিশ একুশ বাইশ তেইশ চব্বিশ পঁচিশ ছাব্বিশ সাতাশ আটাশ উনত্রিশ ত্রিশ একত্রিশ বত্রিশ তেত্রিশ চৌত্রিশ " +
  "পঁয়ত্রিশ ছত্রিশ সাঁইত্রিশ আটত্রিশ উনচল্লিশ চল্লিশ একচল্লিশ বিয়াল্লিশ তেতাল্লিশ চুয়াল্লিশ পঁয়তাল্লিশ " +
  "ছেচল্লিশ সাতচল্লিশ আটচল্লিশ উনপঞ্চাশ পঞ্চাশ একান্ন বাহান্ন তিপ্পান্ন চুয়ান্ন পঞ্চান্ন ছাপ্পান্ন সাতান্ন " +
  "আটান্ন উনষাট ষাট একষট্টি বাষট্টি তেষট্টি চৌষট্টি পঁয়ষট্টি ছেষট্টি সাতষট্টি আটষট্টি উনসত্তর সত্তর " +
  "একাত্তর বাহাত্তর তিয়াত্তর চুয়াত্তর পঁচাত্তর ছিয়াত্তর সাতাত্তর আটাত্তর উনআশি আশি একাশি বিরাশি তিরাশি " +
  "চুরাশি পঁচাশি ছিয়াশি সাতাশি অষ্টাশি উননব্বই নব্বই একানব্বই বিরানব্বই তিরানব্বই চুরানব্বই পঁচানব্বই " +
  "ছিয়ানব্বই সাতানব্বই আটানব্বই নিরানব্বই"
).split(" ");

/**
 * Whole taka in words: "Twenty-two thousand two hundred sixty taka only" /
 * "বাইশ হাজার দুই শত ষাট টাকা মাত্র". Crore, lakh, thousand, hundred, as on Bangladeshi cheques.
 */
export function amountInWords(amount: number, locale: Locale): string {
  const n = Math.round(Math.abs(amount));
  const w99 = locale === "bn" ? (x: number) => BN_99[x]! : en99;
  const units: [number, string, string][] = [
    [10_000_000, "crore", "কোটি"],
    [100_000, "lakh", "লাখ"],
    [1000, "thousand", "হাজার"],
    [100, "hundred", "শত"],
  ];
  const words = (x: number): string[] => {
    const out: string[] = [];
    let rest = x;
    for (const [size, en, bn] of units) {
      if (rest >= size) {
        const count = Math.floor(rest / size);
        // Above 99 crore the crore count is itself in words ("one hundred crore").
        out.push(...(count > 99 ? words(count) : [w99(count)]), locale === "bn" ? bn : en);
        rest %= size;
      }
    }
    if (rest) out.push(w99(rest));
    return out;
  };
  const body = n ? words(n).join(" ") : w99(0) || "zero";
  if (locale === "bn") return `${body} টাকা মাত্র`;
  const s = `${body} taka only`;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// ---- What the quote shows ---------------------------------------------------------------------

export type QuoteRow = {
  title: string;
  quantity: number | null;
  unit: number | null;
  amount: number | null;
  muted?: boolean;
  /** Cable or conduit: the quantity is a length in metres (issue 1379). */
  metres?: boolean;
};

export type QuoteData = {
  number: string;
  date: string;
  seller: InvoiceData["seller"] & { whatsapp: string | null };
  label: string;
  /** "Built with Package Builder · … · about 30 days of recording on motion (estimate)". */
  summary: string;
  rows: QuoteRow[];
  /** [label, value, bold]: value is a price or a text ("Confirmed over the phone"). */
  totals: [string, number | string, boolean][];
  /** Exactly `result.totals.total`: what the builder shows on screen (spec §2.2, #595). */
  total: number;
  in_words: string;
  /** Under the totals: "To confirm the installation price: Hotline … · WhatsApp …" (phone). */
  call: string | null;
  note: string;
  /** The Wi-Fi / 4G warnings the builder shows (#1350): NVR support, coverage, where 4G records. */
  warnings: string[];
  terms: string[];
  link: string;
  /** The line under the QR code. */
  scan: string;
};

/** The part of a priced package its picks come from; a stored quotation has its lines too. */
export type Priced = {
  lines: readonly { role: string; variant_id: string; quantity: number; mount?: string }[];
};

type CameraMount = NonNullable<Picks["cameras"]>[number]["mount"];

/** The picks that reproduce this exact package (the QR link opens it). */
export function picksOf(result: Priced): Picks {
  const pick = (role: string) => {
    const l = result.lines.find((x) => x.role === role);
    return l ? { variant_id: l.variant_id, quantity: l.quantity } : undefined;
  };
  const cameras = result.lines
    .filter((l) => l.role === "camera")
    .map((l) => ({
      variant_id: l.variant_id,
      quantity: l.quantity,
      ...(l.mount ? { mount: l.mount as CameraMount } : {}),
    }));
  const recorder = pick("recorder");
  const disk = pick("disk");
  const poe = pick("poe_switch");
  return {
    ...(cameras.length ? { cameras } : {}),
    ...(recorder ? { recorder } : {}),
    ...(disk ? { disk } : {}),
    ...(poe ? { poe_switch: poe } : {}),
  };
}

/**
 * `picksOf`, keeping the customer's "no PoE switch" (`poe_switch: null`) when the package has
 * none: without it, reopening the package in the builder would add a switch back (#607 review I2).
 * Used by every link that reopens a package (QR code, "Edit in builder", saved packages).
 */
export function reopenPicks(result: Priced, chosen?: { poe_switch?: unknown } | null): Picks {
  const picks = picksOf(result);
  return chosen?.poe_switch === null && !picks.poe_switch ? { ...picks, poe_switch: null } : picks;
}

/**
 * The builder link for the QR code: the storefront's `?p=` encoding (URL-safe base64 of the
 * state JSON, no padding; apps/storefront/src/lib/builder/state.ts), opened on Review (step 7).
 */
export function packageLink(
  storefront: string,
  locale: Locale,
  result: BuildResult,
  request: QuoteBody["request"],
) {
  const state = { answers: request.answers, picks: reopenPicks(result, request.picks), step: 7 };
  const p = Buffer.from(JSON.stringify(state)).toString("base64url");
  return `${storefront.replace(/\/+$/, "")}${locale === "bn" ? "/bn" : ""}/package-builder/cctv?p=${p}`;
}

/** "ARV-Q-2612-7K3F": the shop's short name, year and month (Dhaka), and a code of the package. */
export function quoteNumber(shortName: string, result: BuildResult | SecurityResult): string {
  const prefix =
    shortName
      .replace(/[^A-Za-z]/g, "")
      .slice(0, 3)
      .toUpperCase() || "Q";
  const yymm = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dhaka",
    year: "2-digit",
    month: "2-digit",
  })
    .formatToParts(new Date(result.quote.priced_at))
    .reduce((s, p) => (p.type === "year" ? p.value + s : p.type === "month" ? s + p.value : s), "");
  const seed = JSON.stringify([
    result.quote.priced_at,
    result.lines.map((l) => [l.variant_id, l.quantity]),
  ]);
  const code = BigInt(`0x${createHash("sha256").update(seed).digest("hex").slice(0, 12)}`)
    .toString(36)
    .toUpperCase()
    .slice(-4)
    .padStart(4, "0");
  return `${prefix}-Q-${yymm}-${code}`;
}

type Business = BusinessSetting & { whatsapp?: string | null };

export function quoteData(
  result: BuildResult | SecurityResult,
  body: QuoteBody | SecurityQuoteBody,
  business: Business | null,
  storefront: string,
  /** A quotation saved to the account (#607): its own number and the last day Accept works. */
  stored?: { number: string; expires_at: Date },
  /** The package's read-only shared link (issue 600) for the QR code; else the builder link. */
  shared?: string,
): QuoteData {
  const locale = body.locale;
  const t = T[locale];
  const seller = { ...sellerOf(business, locale), whatsapp: business?.whatsapp?.trim() || null };
  const inst = result.installation;
  // What differs between the builders (issue 609); the rest of the page is one layout.
  const own =
    result.builder === "security"
      ? securityParts(result, (body as SecurityQuoteBody).request, storefront, locale)
      : cctvParts(result, (body as QuoteBody).request, storefront, locale);
  const rows: QuoteRow[] = result.lines.map((l) => ({
    title: l.title,
    quantity: l.quantity,
    unit: l.unit_price,
    amount: l.total,
    ...(l.role === "cable" || l.role === "conduit" ? { metres: true } : {}),
  }));
  rows.push(...own.requested);
  const totals: QuoteData["totals"] = [[t.partsSubtotal, result.totals.items, false]];
  let call: string | null = null;
  if ((inst.mode === "band" || inst.mode === "per_door") && inst.amount !== null) {
    rows.push({ title: t.installation, quantity: 1, unit: inst.amount, amount: inst.amount });
    for (const e of own.extras) {
      rows.push({
        title: `+ ${e.label[locale]}`,
        quantity: null,
        unit: null,
        amount: e.amount,
        muted: true,
      });
    }
    totals.push([t.installationLabel, inst.amount, false]);
  } else if (inst.mode === "phone") {
    rows.push({ title: t.installationPhone, quantity: null, unit: null, amount: null });
    totals.push([t.installationLabel, t.phonePrice, false]);
    const lines = [
      seller.hotline && `${t.hotline} ${seller.hotline}`,
      seller.whatsapp && `${t.whatsapp} ${seller.whatsapp}`,
    ].filter((x): x is string => !!x);
    if (lines.length) call = t.call(lines);
  } else if (inst.mode === "survey") {
    rows.push({ title: t.survey, quantity: null, unit: null, amount: null });
    totals.push([t.installationLabel, t.surveyPrice, false]);
  }
  totals.push([t.vat, t.vatText, false]);
  totals.push([t.total, result.totals.total, true]);
  return {
    number: stored?.number ?? quoteNumber(business?.short_name ?? seller.name, result),
    date: formatDate(result.quote.priced_at, locale),
    seller,
    label: own.label[locale],
    summary: [t.built, ...(own.days ? [t.days(own.days)] : [])].join(" · "),
    rows,
    totals,
    total: result.totals.total,
    in_words: t.inWords(amountInWords(result.totals.total, locale)),
    call,
    note: result.quote.note[locale],
    warnings: own.warnings,
    terms: [
      ...(stored ? [t.validUntil(formatDate(stored.expires_at.toISOString(), locale))] : []),
      t.termDate,
      ...inst.quoted_separately.map((q) => q[locale]),
      ...(own.estimate ? [t.termEstimate] : []),
    ],
    link: shared ?? own.link,
    scan: t.scan,
  };
}

type OwnParts = {
  label: L10n;
  /** What the package asks for and does not charge: a row without a price. */
  requested: QuoteRow[];
  extras: { label: L10n; amount: number }[];
  warnings: string[];
  days: number | null;
  /** The recording days are an estimate: the page says so. */
  estimate: boolean;
  link: string;
};

function cctvParts(
  result: BuildResult,
  request: QuoteBody["request"],
  storefront: string,
  locale: Locale,
): OwnParts {
  return {
    label: packageLabel(result.answers),
    requested: [],
    extras: result.installation.extras,
    warnings: result.checks
      .filter((c) => c.id === "wireless" && c.level !== "ok")
      .map((c) => c.message[locale]),
    days: result.storage?.days_motion ?? null,
    estimate: !!result.storage,
    link: packageLink(storefront, locale, result, request),
  };
}

/**
 * Shop notes that are not about the package itself: the staff's margin guard, prices since the
 * customer last looked, and travel, which is already under the terms.
 */
const NOT_ON_PAPER: readonly string[] = ["margin", "price_changed", "outside_dhaka"];

/**
 * A Security package (issue 609): every warning of its checks is printed in the approved words
 * the builder shows (what the lock does in a power cut among them), so nothing about safety is
 * only on the screen.
 */
function securityParts(
  result: SecurityResult,
  request: SecurityQuoteBody["request"],
  storefront: string,
  locale: Locale,
): OwnParts {
  // The door question is asked again whenever a package is opened: its answer is not in a link.
  const answers = withoutDoorAnswer(request.answers);
  const state = { builder: "security", answers, ...(request.picks && { picks: request.picks }) };
  const p = Buffer.from(JSON.stringify(state)).toString("base64url");
  return {
    label: securityLabel(request.answers),
    requested: result.requested.map((r) => ({
      title: r.title,
      quantity: r.quantity,
      unit: null,
      amount: null,
    })),
    extras: [],
    warnings: result.checks
      .filter((c) => c.level !== "ok" && !NOT_ON_PAPER.includes(c.id))
      .map((c) => c.message[locale]),
    days: null,
    estimate: false,
    link: `${storefront.replace(/\/+$/, "")}${locale === "bn" ? "/bn" : ""}/package-builder/security?p=${p}`,
  };
}

/**
 * A staff quotation (#607, F-33 B2B): products and quantities priced live by the server, with the
 * same layout, seller details and terms as the builder quote, its number and "Valid until". The
 * QR code opens the customer's quotations page; nothing here comes from the customer.
 */
export function staffQuoteData(
  input: {
    title: string;
    lines: { title: string; quantity: number; unit_price: number; total: number }[];
    subtotal: number;
    total: number;
  },
  locale: Locale,
  business: Business | null,
  storefront: string,
  stored: { number: string; expires_at: Date; quoted_at: Date },
): QuoteData {
  const t = T[locale];
  const seller = { ...sellerOf(business, locale), whatsapp: business?.whatsapp?.trim() || null };
  const count = input.lines.reduce((n, l) => n + l.quantity, 0);
  return {
    number: stored.number,
    date: formatDate(stored.quoted_at.toISOString(), locale),
    seller,
    label: input.title,
    summary: t.items(count),
    rows: input.lines.map((l) => ({
      title: l.title,
      quantity: l.quantity,
      unit: l.unit_price,
      amount: l.total,
    })),
    totals: [
      [t.subtotal, input.subtotal, false],
      [t.vat, t.vatText, false],
      [t.total, input.total, true],
    ],
    total: input.total,
    in_words: t.inWords(amountInWords(input.total, locale)),
    call: null,
    note: t.priceNote,
    warnings: [],
    terms: [t.validUntil(formatDate(stored.expires_at.toISOString(), locale))],
    link: `${storefront.replace(/\/+$/, "")}${locale === "bn" ? "/bn" : ""}/account/quotations`,
    scan: t.scanAccount,
  };
}

// ---- Drawing ----------------------------------------------------------------------------------

const LEGAL_LABEL: Record<string, (t: (typeof T)[Locale]) => string> = {
  trade_licence: (t) => t.tradeLicence,
  tin: () => "TIN",
  bin: () => "BIN",
  dbid: () => "DBID",
};

/** tokens.json beside the clients folder: `<repo>/packages/tokens/dist/` (in the image: /app). */
export const tokensFileFor = (clientsDir: string) =>
  path.resolve(clientsDir, "../packages/tokens/dist/tokens.json");

/** The client's header logo (clients/<id>/brand, light variant of client.json theme.logo). */
export type Logo = { svg: string; width: number; height: number } | null;

export function loadLogo(clientsDir: string, clientId: string, option: string): Logo {
  try {
    const dir = path.join(clientsDir, clientId, "brand");
    const manifest = JSON.parse(readFileSync(path.join(dir, "logos.json"), "utf8")) as {
      options: Record<string, { light: { src: string; width: number; height: number } }>;
    };
    const light = manifest.options[option]?.light;
    if (!light || !/^[\w.-]+\.svg$/.test(light.src)) return null;
    return {
      svg: readFileSync(path.join(dir, light.src), "utf8"),
      width: light.width,
      height: light.height,
    };
  } catch {
    // No brand folder (a new client): the shop's name is printed instead.
    return null;
  }
}

export function drawQr(doc: Doc, link: string, x: number, y: number, size: number) {
  const qr = qrcode(0, "M");
  qr.addData(link, "Byte");
  qr.make();
  const n = qr.getModuleCount();
  const cell = size / n;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.isDark(r, c)) doc.rect(x + c * cell, y + r * cell, cell + 0.05, cell + 0.05);
    }
  }
  doc.fill();
}

function drawQuote(doc: Doc, q: QuoteData, locale: Locale, logo: Logo, colors: Colors) {
  const t = T[locale];
  const full = doc.page.width - MARGIN * 2;
  const half = full / 2 - 10;
  const rightX = MARGIN + full - half;
  // Text in the theme's text colour; the heading and the link in its brand text colour (P-10).
  const ink = colors?.text ?? "black";
  const brand = (draw: () => number) => {
    if (colors) doc.fillColor(colors.brand);
    const y = draw();
    doc.fillColor(ink);
    return y;
  };
  doc.fillColor(ink);
  // Labels and notes in the solid secondary text colour (prints dark enough, Bangla review),
  // not a lighter tint of the text colour; without tokens, as on the invoice.
  const write = (d: Doc, text: string, x: number, y: number, st: Style = {}) => {
    if (!st.muted || !colors) return writeText(d, text, x, y, st);
    d.fillColor(colors.muted);
    const out = writeText(d, text, x, y, { ...st, muted: false });
    d.fillColor(ink);
    return out;
  };

  // Logo (or the shop's name) left; QUOTATION, number and date right.
  let y = MARGIN;
  if (logo) {
    const h = 30;
    const w = (logo.width / logo.height) * h;
    SVGtoPDF(doc, logo.svg, MARGIN, y, {
      width: w,
      height: h,
      preserveAspectRatio: "xMinYMin meet",
    });
    y += h;
  } else {
    y = write(doc, q.seller.name, MARGIN, y, { size: 15, bold: true, width: half });
  }
  let ry = brand(() =>
    write(doc, t.quotation, rightX, MARGIN - 2, { size: 20, bold: true, width: half, right: true }),
  );
  ry = write(doc, `${t.no} ${q.number}`, rightX, ry + 2, { bold: true, width: half, right: true });
  ry = write(doc, `${t.date}: ${q.date}`, rightX, ry, { width: half, right: true, muted: true });
  y = Math.max(y, ry) + 18;

  // From: the seller, from Settings → Business.
  let fy = write(doc, t.from, MARGIN, y, { size: 8, bold: true, muted: true, width: half });
  fy = write(doc, q.seller.name, MARGIN, fy + 2, { bold: true, size: 11, width: half });
  for (const line of [
    q.seller.legal_name,
    q.seller.address,
    [q.seller.hotline && `${t.hotline}: ${q.seller.hotline}`, q.seller.email]
      .filter(Boolean)
      .join(" · "),
  ]) {
    if (line) fy = write(doc, line, MARGIN, fy, { width: half, muted: true });
  }
  if (q.seller.legal.length) {
    fy = write(
      doc,
      q.seller.legal.map((l) => `${LEGAL_LABEL[l.id]!(t)}: ${l.value}`).join(" · "),
      MARGIN,
      fy,
      { width: half, muted: true, size: 8.5 },
    );
  }
  y = fy + 16;

  // The package: its name and what the builder checked.
  const boxTop = y;
  let by = write(doc, q.label, MARGIN + 12, y + 10, { bold: true, size: 11, width: full - 24 });
  by = write(doc, q.summary, MARGIN + 12, by + 1, { muted: true, size: 8.5, width: full - 24 });
  // A light tint over the box (5%: the text under it keeps its contrast).
  doc
    .roundedRect(MARGIN, boxTop, full, by + 10 - boxTop, 6)
    .fillOpacity(0.05)
    .fill()
    .fillOpacity(1);
  y = by + 22;

  // Items: # · item · qty · unit · amount.
  const col = { n: 22, qty: 50, unit: 70, amount: 80 };
  const titleW = full - col.n - col.qty - col.unit - col.amount - 12;
  const x = {
    n: MARGIN + 6,
    title: MARGIN + 6 + col.n,
    qty: MARGIN + full - col.amount - col.unit - col.qty - 6,
    unit: MARGIN + full - col.amount - col.unit - 6,
    amount: MARGIN + full - col.amount - 6,
  };
  const row = (cells: [string, string, string, string, string], bold: boolean, muted = false) => {
    if (y > doc.page.height - MARGIN - 60) {
      doc.addPage();
      y = MARGIN;
    }
    write(doc, cells[0], x.n, y, { bold, muted });
    const bottom = write(doc, cells[1], x.title, y, { bold, muted, width: titleW });
    write(doc, cells[2], x.qty, y, { bold, muted, width: col.qty, right: true });
    write(doc, cells[3], x.unit, y, { bold, muted, width: col.unit, right: true });
    write(doc, cells[4], x.amount, y, { bold, muted, width: col.amount, right: true });
    y = bottom + 4;
    rule(doc, y);
    y += 5;
  };
  rule(doc, y - 5);
  row(["#", t.item, t.qty, t.unit, t.amount], true);
  // Amounts in the table without ৳ (the column says ৳), as in P-10.
  const plain = (v: number) => formatPrice(v).replace(/৳\s?/, "");
  let n = 0;
  for (const r of q.rows) {
    if (!r.muted) n += 1;
    row(
      [
        r.muted ? "" : String(n),
        r.title,
        r.quantity === null ? "" : r.metres ? `${r.quantity} ${t.metre}` : String(r.quantity),
        r.unit === null ? "" : plain(r.unit),
        r.amount === null ? "—" : plain(r.amount),
      ],
      false,
      r.muted,
    );
  }

  // QR code to the package online (left) beside the totals (right); then the amount in words,
  // the installation call line and the note.
  // Room for all of it on one page: 300 with two warnings, 30 more for each one after that.
  if (y > doc.page.height - MARGIN - 300 - 30 * Math.max(0, q.warnings.length - 2)) {
    doc.addPage();
    y = MARGIN;
  }
  y += 6;
  const qr = 88;
  drawQr(doc, q.link, MARGIN, y, qr);
  let qy = write(doc, q.scan, MARGIN, y + qr + 4, { muted: true, size: 8, width: 150 });
  qy = brand(() =>
    write(doc, new URL(q.link).host, MARGIN, qy, { bold: true, size: 8.5, width: 150 }),
  );
  const labelW = 200;
  const valueW = 170;
  const lx = MARGIN + full - valueW - labelW - 10;
  for (const [label, value, bold] of q.totals) {
    const size = bold ? 13 : BODY;
    write(doc, label, lx, y, { bold, size, width: labelW, right: true, muted: !bold });
    y = write(doc, typeof value === "number" ? formatPrice(value) : value, lx + labelW + 10, y, {
      bold: true,
      size,
      width: valueW,
      right: true,
    });
    y += 4;
  }
  // The signature line under the totals, beside the QR code.
  const sx = MARGIN + full - 170;
  const sy = Math.max(y + 22, qy - 12);
  doc
    .moveTo(sx, sy)
    .lineTo(MARGIN + full, sy)
    .lineWidth(0.7)
    .strokeOpacity(0.4)
    .stroke()
    .strokeOpacity(1);
  y = write(doc, t.signature, sx, sy + 4, { muted: true, size: 8.5, width: 170, right: true });
  y = Math.max(y, qy);
  y = write(doc, q.in_words, MARGIN, y + 10, { width: full });
  if (q.call) y = write(doc, q.call, MARGIN, y + 2, { width: full });
  y = write(doc, q.note, MARGIN, y + 2, { width: full, bold: true });
  if (q.warnings.length) {
    y = write(doc, t.pleaseNote, MARGIN, y + 6, { width: full, bold: true });
    for (const w of q.warnings) y = write(doc, `•  ${w}`, MARGIN, y + 1, { width: full });
  }

  // Terms.
  const termsTop = y + 12;
  let ty = write(doc, t.terms, MARGIN + 12, termsTop + 10, { bold: true, width: full - 24 });
  for (const term of q.terms)
    ty = write(doc, `•  ${term}`, MARGIN + 12, ty + 1, {
      muted: true,
      size: 8.5,
      width: full - 24,
    });
  doc
    .roundedRect(MARGIN, termsTop, full, ty + 10 - termsTop, 6)
    .lineWidth(0.7)
    .strokeOpacity(0.25)
    .stroke()
    .strokeOpacity(1);
}

/** The theme's colours for the PDF (token values); null prints in black. */
export type Colors = { text: string; muted: string; brand: string } | null;

/**
 * The palette's light colours from the design tokens (`packages/tokens/dist/tokens.json`, built
 * from the Figma variables; the backend image copies it next to `clients/`): `text-primary`,
 * `text-secondary` (labels and notes: solid, so they print dark enough) and `brand-primary-text`.
 * null when not found. `tokensFile`: that file's path.
 */
export function loadColors(palette: string, tokensFile: string): Colors {
  try {
    const tokens = JSON.parse(readFileSync(tokensFile, "utf8")) as {
      themes: { id: string; colors: { light: Record<string, string> } }[];
    };
    const light = tokens.themes.find((t) => t.id === palette)?.colors.light;
    const hex = /^#[0-9a-f]{6}$/i;
    const text = light?.["text-primary"];
    const muted = light?.["text-secondary"];
    const brand = light?.["brand-primary-text"];
    return [text, muted, brand].every((c) => c && hex.test(c))
      ? { text: text!, muted: muted!, brand: brand! }
      : null;
  } catch {
    return null;
  }
}

/** The quote as one A4 PDF. */
export function renderQuote(
  q: QuoteData,
  locale: Locale,
  logo: Logo,
  colors: Colors = null,
): Promise<Buffer> {
  const { doc, done } = newPdf(locale, `${T[locale].quotation} ${q.number}`);
  doc.addPage();
  drawQuote(doc, q, locale, logo, colors);
  doc.end();
  return done;
}

/**
 * A PDF takes the CPU for 50–200 ms (Bangla shaping), whoever asks (security review). Drawing is
 * synchronous, so renders rarely overlap: the in-flight cap bounds memory, and a per-process
 * sliding window bounds CPU (at most RENDER_WINDOW.max starts in RENDER_WINDOW.ms). `null` =
 * busy: the route answers 503 with Retry-After.
 */
export const MAX_RENDERS = 2;
export const RENDER_WINDOW = { max: 30, ms: 60_000 };
let rendering = 0;
let starts: number[] = [];
export async function inRenderSlot<T>(render: () => Promise<T>): Promise<T | null> {
  const now = Date.now();
  starts = starts.filter((at) => now - at < RENDER_WINDOW.ms);
  if (rendering >= MAX_RENDERS || starts.length >= RENDER_WINDOW.max) return null;
  starts.push(now);
  rendering += 1;
  try {
    return await render();
  } finally {
    rendering -= 1;
  }
}

/** Tests only: forget the window. */
export function resetRenderWindow() {
  starts = [];
}
