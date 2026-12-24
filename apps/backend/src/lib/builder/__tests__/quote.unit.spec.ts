import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";
import type { BuildResult } from "@technova/clients/builder" with { "resolution-mode": "import" };
import { formatPrice } from "../../email/format";
import {
  amountInWords,
  inRenderSlot,
  loadColors,
  loadLogo,
  MAX_RENDERS,
  packageLink,
  QuoteBody,
  quoteData,
  quoteNumber,
  RENDER_WINDOW,
  renderQuote,
  resetRenderWindow,
  tokensFileFor,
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
    answers: { place: "home", cameras: { indoor: 2, outdoor: 2 } } as BuildResult["answers"],
    suggested_system: "analog",
    addon_offers: [],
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
  it("several PoE switches: one row with their count, and the QR link keeps it (issue 1353)", () => {
    const r = result();
    r.lines.push(line("poe_switch", 9, 3, 9300) as never);
    const q = quoteData(r, body("en"), business, SHOP);
    expect(q.rows.find((row) => row.title === "Part 9 (poe_switch)")).toMatchObject({
      quantity: 3,
      amount: 27900,
    });
    const state = JSON.parse(
      Buffer.from(
        new URL(packageLink(SHOP, "en", r, body("en").request)).searchParams.get("p")!,
        "base64url",
      ).toString(),
    );
    expect(state.picks.poe_switch).toEqual({ variant_id: "variant_9", quantity: 3 });
  });

  it("the QR code opens the shared link when there is one (issue 600), else the builder", () => {
    const shared = `${SHOP}/b/${"C".repeat(22)}`;
    expect(quoteData(result(), body("en"), business, SHOP, undefined, shared).link).toBe(shared);
    expect(quoteData(result(), body("en"), business, SHOP).link).toMatch(
      /\/package-builder\/cctv\?p=/,
    );
  });

  it("cable and conduit rows are lengths in metres (issue 1379)", () => {
    const r = result();
    r.lines.push(line("cable", 6, 100, 14) as never, line("conduit", 7, 20, 30) as never);
    const q = quoteData(r, body("en"), business, SHOP);
    const by = (t: string) => q.rows.find((row) => row.title === t)!;
    expect(by("Part 6 (cable)")).toMatchObject({ quantity: 100, metres: true });
    expect(by("Part 7 (conduit)")).toMatchObject({ quantity: 20, metres: true });
    expect(by("Part 1 (camera)").metres).toBeUndefined();
  });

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

  it("a saved quotation (#607): its own number and 'Valid until', still no price promise", () => {
    const stored = { number: "Q-2026-00091", expires_at: new Date("2026-12-28T17:59:59.999Z") };
    const en = quoteData(result(), body("en"), business, SHOP, stored);
    expect(en.number).toBe("Q-2026-00091");
    expect(en.terms[0]).toBe("Valid until December 28, 2026.");
    expect(en.note).toBe(result().quote.note.en);
    const bn = quoteData(result(), body("bn"), business, SHOP, stored);
    expect(bn.terms[0]).toMatch(/পর্যন্ত বৈধ।$/);
    expect(JSON.stringify(en)).not.toMatch(/hold|within|hours/i);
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

  it("the QR link keeps 'no PoE switch' (poe_switch: null), so the builder does not add one (#607)", () => {
    const request = QuoteBody.parse({
      request: {
        answers: { place: "home", cameras: { indoor: 2, outdoor: 2 } },
        picks: { poe_switch: null },
      },
      locale: "en",
    }).request;
    const open = (req: QuoteBody["request"], r = result()) =>
      JSON.parse(
        Buffer.from(
          new URL(packageLink(SHOP, "en", r, req)).searchParams.get("p")!,
          "base64url",
        ).toString(),
      );
    const state = open(request);
    expect(state.picks.poe_switch).toBeNull();
    // Round trip: the link's state is a valid request again, still without a switch.
    expect(
      open(
        QuoteBody.parse({ request: { answers: state.answers, picks: state.picks }, locale: "en" })
          .request,
      ).picks.poe_switch,
    ).toBeNull();
    // Not chosen: nothing added; a switch in the package wins over an old null.
    expect(open(body("en").request).picks).not.toHaveProperty("poe_switch");
    const withSwitch = result();
    withSwitch.lines.push(line("poe_switch", 9, 1, 4000) as (typeof withSwitch.lines)[number]);
    expect(open(request, withSwitch).picks.poe_switch).toEqual({
      variant_id: "variant_9",
      quantity: 1,
    });
  });

  it("the number: the shop's prefix, year and month in Dhaka, and a code of the package", () => {
    expect(quoteNumber("Example Shop", result())).toMatch(/^EXA-Q-2612-[0-9A-Z]{4}$/);
    expect(quoteNumber("Example", result())).toBe(quoteNumber("Example", result()));
  });

  it("prints nothing a shopper wrote: no label, prices or details from the body", () => {
    const ok = body("en");
    for (const extra of [
      { total: 1 },
      { label: { en: "FREE CCTV", bn: "x" } },
      { prepared_for: { name: "x" } },
    ]) {
      expect(QuoteBody.safeParse({ ...ok, ...extra }).success).toBe(false);
    }
    // The name comes from the engine's answers.
    expect(quoteData(result(), ok, business, SHOP).label).toBe(
      "CCTV package · Home / flat · 4 cameras",
    );
    expect(quoteData(result(), body("bn"), business, SHOP).label).toBe(
      "সিসিটিভি প্যাকেজ · বাসা / ফ্ল্যাট · 4টি ক্যামেরা",
    );
  });

  it("at most 30 renders start in a minute on this process; the window frees after 60 s", async () => {
    jest.useFakeTimers({ now: new Date("2026-12-17T10:00:00Z") });
    try {
      resetRenderWindow();
      for (let i = 0; i < RENDER_WINDOW.max; i++) {
        expect(await inRenderSlot(async () => i)).toBe(i);
      }
      expect(RENDER_WINDOW).toEqual({ max: 30, ms: 60_000 });
      // The 31st within the minute is refused, also a little later.
      expect(await inRenderSlot(async () => "31st")).toBeNull();
      jest.advanceTimersByTime(59_000);
      expect(await inRenderSlot(async () => "still")).toBeNull();
      // A minute after the first starts, the window is free again.
      jest.advanceTimersByTime(1_000);
      expect(await inRenderSlot(async () => "again")).toBe("again");
    } finally {
      jest.useRealTimers();
      resetRenderWindow();
    }
  });

  it("at most two PDFs are drawn at a time; the third is told to come back", async () => {
    const gates: (() => void)[] = [];
    const slow = () =>
      inRenderSlot(() => new Promise<string>((done) => gates.push(() => done("pdf"))));
    const first = slow();
    const second = slow();
    expect(await inRenderSlot(async () => "third")).toBeNull();
    expect(MAX_RENDERS).toBe(2);
    gates.forEach((open) => open());
    expect(await Promise.all([first, second])).toEqual(["pdf", "pdf"]);
    // Free again, also after a render that failed.
    await expect(inRenderSlot(() => Promise.reject(new Error("x")))).rejects.toThrow("x");
    expect(await inRenderSlot(async () => "again")).toBe("again");
  });
});

describe("the PDF", () => {
  const clients = path.resolve(__dirname, "../../../../../../clients");
  // Any client folder with a logo manifest: the code never names a client.
  const withLogo = readdirSync(clients).find((id) =>
    existsSync(path.join(clients, id, "brand", "logos.json")),
  )!;
  // tokens.json holds the palettes of the client it was built for (all of them without CLIENT).
  const tokensFile = tokensFileFor(clients);
  const palette = (JSON.parse(readFileSync(tokensFile, "utf8")) as { themes: { id: string }[] })
    .themes[0]!.id;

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
        const colors = loadColors(palette, tokensFile);
        const pdf = await renderQuote(q, locale, loadLogo(clients, withLogo, "A"), colors);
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

  it.each([
    ["en", "Trade licence"],
    ["bn", "ট্রেড লাইসেন্স"],
  ] as const)(
    "%s: a legal id prints only when it has a value, never 'Trade licence: —'",
    async (locale, label) => {
      const none = { trade_licence: null, tin: null, bin: null, dbid: null };
      const printed = async (legal: Record<keyof typeof none, string | null>) => {
        const spy = jest.spyOn(PDFDocument.prototype, "text");
        try {
          const q = quoteData(result(), body(locale), { ...business, legal }, SHOP);
          await renderQuote(q, locale, null);
          return spy.mock.calls.map((c) => String(c[0])).join("");
        } finally {
          spy.mockRestore();
        }
      };
      const set = await printed({ ...none, trade_licence: "TRAD/1" });
      expect(set).toContain(label);
      expect(set).toContain("TRAD/1");
      for (const trade_licence of [null, "", "   "]) {
        for (const legal of [
          { ...none, trade_licence },
          { ...none, trade_licence, tin: "123456789012" },
        ]) {
          const text = await printed(legal);
          expect(text).not.toContain(label);
          expect(text).not.toContain(": —");
          expect(text.includes("TIN: 123456789012")).toBe(!!legal.tin);
        }
      }
    },
  );

  it("a client without a brand folder prints its name instead of a logo", () => {
    expect(loadLogo(clients, "no-such-client", "A")).toBeNull();
    expect(loadLogo(clients, withLogo, "A")).toMatchObject({ width: expect.any(Number) });
  });

  it("colours are the palette's tokens; an unknown palette prints in black", () => {
    expect(loadColors(palette, tokensFile)).toEqual({
      text: expect.stringMatching(/^#[0-9A-F]{6}$/i),
      muted: expect.stringMatching(/^#[0-9A-F]{6}$/i),
      brand: expect.stringMatching(/^#[0-9A-F]{6}$/i),
    });
    expect(loadColors("no-such-palette", tokensFile)).toBeNull();
  });
});

describe("Wi-Fi / 4G packages in the PDF (issue 1350)", () => {
  // The real engine (the builder's own answer), on a catalogue of a 4G and a Wi-Fi camera and an
  // NVR of another brand.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { evaluate } = require("@technova/clients/builder-engine") as {
    evaluate: (req: unknown, catalogue: unknown[], ctx: unknown) => BuildResult;
  };
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DEFAULT_BUILDER_SETTINGS } = require("@technova/clients/builder") as {
    DEFAULT_BUILDER_SETTINGS: unknown;
  };
  const cam = (id: string, connection: string, brand: string) => ({
    product_id: `prod_${id}`,
    variant_id: `var_${id}`,
    title: `${connection.toUpperCase()} Camera ${id}`,
    path: `/${id}`,
    thumbnail: null,
    sku: id,
    brand,
    price: 5000,
    stock: "in",
    available: 20,
    attributes: { signal: "ip", resolution_mp: 3, indoor_outdoor: "outdoor", connection },
  });
  const nvr = {
    ...cam("nvr", "poe", "Other"),
    title: "8-Channel NVR",
    attributes: { signal: "ip", channels: 8, hdd_bays: 1, max_hdd_tb: 8 },
  };
  const ctx = {
    settings: DEFAULT_BUILDER_SETTINGS,
    installs: true,
    min_margin_pct: 0,
    now: "2026-12-17T06:00:00.000Z",
  };
  const answers = { place: "home", cameras: { indoor: 0, outdoor: 2 }, system: "ip" };
  const build = (picks: { variant_id: string; quantity: number }[]) =>
    evaluate(
      { answers, picks: { cameras: picks } },
      [cam("g4", "4g", "Imou"), cam("wf", "wifi", "Imou"), nvr],
      ctx,
    );

  it.each(["en", "bn"] as const)(
    "%s: a 4G-only package (no recorder line) renders and lists where it records",
    async (locale) => {
      const r = build([{ variant_id: "var_g4", quantity: 2 }]);
      expect(r.lines.some((l) => l.role === "recorder")).toBe(false);
      const q = quoteData(r, QuoteBody.parse({ request: { answers }, locale }), business, SHOP);
      const warning = r.checks.find((c) => c.id === "wireless")!.message[locale];
      expect(q.warnings).toEqual([warning]);
      const spy = jest.spyOn(PDFDocument.prototype, "text");
      const pdf = await renderQuote(q, locale, null);
      const drawn = spy.mock.calls.map((c) => String(c[0])).join("");
      spy.mockRestore();
      expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
      expect(drawn).toContain(locale === "bn" ? "লক্ষ্য করুন" : "Please note");
      // Drawn in script runs: the warning's text, without its spaces between runs, is there.
      expect(drawn.replace(/\s/g, "")).toContain(warning.replace(/\s/g, ""));
      expect(drawn).toContain(formatPrice(r.totals.total).replace("৳", ""));
    },
  );

  it("a Wi-Fi camera on an NVR: the PDF lists the summary's warning, with the coverage note", () => {
    const r = build([{ variant_id: "var_wf", quantity: 2 }]);
    const q = quoteData(r, QuoteBody.parse({ request: { answers }, locale: "en" }), business, SHOP);
    expect(q.warnings).toHaveLength(1);
    expect(q.warnings[0]).toContain("8-Channel NVR");
    expect(q.warnings[0]).toContain("Wi-Fi signal must reach each camera spot");
  });

  it("a wired package lists no warnings", () => {
    expect(quoteData(result(), body("en"), business, SHOP).warnings).toEqual([]);
  });
});

// Spec §2.9 (#545 rule 9): the quotation's legal block. The company and its legal ids come from
// Settings → Business (first values: clients/<id>/client.json); the terms and the VAT wording
// are the quotation's own text. Client names stay out of the code: every client folder is read.
describe("the legal block in the PDF (spec §2.9, #545)", () => {
  // TypeScript ESM, loaded as the engine is above (tsc stays out of the package's sources).
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { defaultSettings } = require("@technova/clients/settings") as {
    defaultSettings: (client: unknown) => { business: { legal_name: string } };
  };
  type Business = Parameters<typeof quoteData>[2];
  const dir = path.resolve(__dirname, "../../../../../../clients");
  const CLIENTS = readdirSync(dir).filter((id) => existsSync(path.join(dir, id, "client.json")));
  /** A client's first business settings, as the seed writes them. */
  const seeded = (id: string) => {
    const raw = JSON.parse(readFileSync(path.join(dir, id, "client.json"), "utf8"));
    const client = { ...raw, seed: { social: {}, legal: {}, ...raw.seed } };
    return defaultSettings(client).business;
  };
  const LEGAL = {
    trade_licence: "TRAD/2026/0042",
    tin: "123456789012",
    bin: "000123456",
    dbid: "DBID-7",
  };
  const NONE = { trade_licence: null, tin: null, bin: null, dbid: null };
  const LABELS = {
    en: { licence: "Trade licence", terms: "Terms", vat: "VAT", vatText: "As applicable" },
    bn: { licence: "ট্রেড লাইসেন্স", terms: "শর্তাবলি", vat: "ভ্যাট", vatText: "প্রযোজ্য হারে" },
  };
  /** What the PDF draws, without spaces: Bangla is drawn in script runs (see issue 1350 above). */
  const drawn = async (business: Business, locale: "en" | "bn") => {
    const q = quoteData(result(), body(locale), business, SHOP);
    const spy = jest.spyOn(PDFDocument.prototype, "text");
    const pdf = await renderQuote(q, locale, null);
    const text = spy.mock.calls.map((c) => String(c[0])).join("");
    spy.mockRestore();
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    return { q, text, flat: text.replace(/\s/g, "") };
  };
  const flat = (s: string) => s.replace(/\s/g, "");
  const cases = CLIENTS.flatMap((id) => (["en", "bn"] as const).map((l) => [id, l] as const));

  it("covers at least two clients", () => expect(CLIENTS.length).toBeGreaterThanOrEqual(2));

  it.each(cases)(
    "%s, %s: company, legal ids, terms and VAT wording are printed",
    async (id, locale) => {
      const business = { ...seeded(id), legal: LEGAL };
      const { q, flat: pdf } = await drawn(business as Business, locale);
      const l = LABELS[locale];
      expect(pdf).toContain(flat(business.legal_name));
      expect(pdf).toContain(flat(`${l.licence}: ${LEGAL.trade_licence}`));
      expect(pdf).toContain(`TIN:${LEGAL.tin}`);
      expect(pdf).toContain(`BIN:${LEGAL.bin}`);
      expect(pdf).toContain(`DBID:${LEGAL.dbid}`);
      expect(pdf).toContain(flat(l.terms));
      expect(q.terms.length).toBeGreaterThan(0);
      for (const term of q.terms) expect(pdf).toContain(flat(term));
      expect(pdf).toContain(flat(l.vat));
      expect(pdf).toContain(flat(l.vatText));
      expect(pdf).not.toMatch(/undefined|null|NaN/);
    },
  );

  it.each(cases)(
    "%s, %s: empty legal ids are left out, nothing reads 'undefined'",
    async (id, locale) => {
      for (const legal of [NONE, { ...NONE, tin: "  ", bin: "" }, undefined]) {
        const { q, flat: pdf } = await drawn({ ...seeded(id), legal } as Business, locale);
        expect(q.seller.legal.map((x) => x.id)).toEqual(["trade_licence"]);
        for (const label of ["TIN", "BIN", "DBID"]) expect(pdf).not.toContain(`${label}:`);
        // The trade licence is always listed; not filled in yet prints the invoice's dash.
        expect(pdf).toContain(flat(`${LABELS[locale].licence}: —`));
        expect(pdf).not.toMatch(/undefined|null|NaN/);
        // No label left without a value, and no stray separator.
        expect(pdf).not.toMatch(/:·|··/);
        expect(pdf).toContain(flat(seeded(id).legal_name));
      }
    },
  );

  it.each(["en", "bn"] as const)(
    "%s: only the ids that are set are printed, in order",
    async (locale) => {
      const legal = { ...NONE, bin: LEGAL.bin };
      const { text } = await drawn({ ...business, legal } as Business, locale);
      expect(text.replace(/\s+/g, " ")).toContain(`: — · BIN: ${LEGAL.bin}`);
      expect(text).not.toMatch(/\b(TIN|DBID):/);
    },
  );

  it("the registered name is printed under a different trading name, and once when they match", async () => {
    expect((await drawn(business, "en")).text).toContain("Example Shop Ltd");
    const same = { ...business, legal_name: business.trading_name.en };
    expect(quoteData(result(), body("en"), same, SHOP).seller.legal_name).toBeNull();
  });

  it.each(["en", "bn"] as const)(
    "%s: no business settings saved yet still prints cleanly",
    async (locale) => {
      const { flat: pdf } = await drawn(null, locale);
      expect(pdf).not.toMatch(/undefined|null|NaN/);
      expect(pdf).not.toMatch(/:·|··/);
      expect(pdf).toContain(flat(LABELS[locale].terms));
      expect(pdf).toContain(flat(LABELS[locale].vatText));
    },
  );
});
