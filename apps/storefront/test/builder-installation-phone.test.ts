import type { BuildResult } from "@technova/clients/builder";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import { BuilderShell } from "../src/components/builder/BuilderShell.tsx";
import { ReviewStep } from "../src/components/builder/BuilderSteps.tsx";
import { QuickQuote } from "../src/components/builder/QuickQuote.tsx";
import { PackageSummary } from "../src/components/builder/PackageSummary.tsx";
import { surveyLabelKey, surveyOffered } from "../src/lib/builder/packages.ts";
import { DEFAULT_STATE } from "../src/lib/builder/state.ts";
import en from "../messages/en.json" with { type: "json" };
import bn from "../messages/bn.json" with { type: "json" };

// The business details come from admin settings (#367); a mock stands in for the Store API.
let business: { hotline?: string; whatsapp?: string } | null = null;
vi.mock("server-only", () => ({}));
vi.mock("../src/lib/data/settings.ts", () => ({ getBusinessSettings: async () => business }));

// The shell's cart drawer and server actions are not under test (they need Next's runtime).
vi.mock("../src/components/cart/CartDrawer.tsx", () => ({ CartDrawer: () => null }));
vi.mock("../src/lib/actions/builder.ts", () => ({
  evaluatePackage: async () => null,
  addPackageToCart: async () => null,
}));
vi.mock("../src/lib/actions/builder-lead.ts", () => ({ sendLead: async () => null }));

// Installation priced over the phone (issue 1328, owner 16 Dec 2026): the summary says so, shows
// no installation amount, the total is the parts only, and nothing promises a response time.

const line = (n: number, unit: number) => ({
  role: "camera" as const,
  product_id: `prod_${n}`,
  variant_id: `var_${n}`,
  title: `Camera ${n}`,
  path: `/cam-${n}`,
  thumbnail: null,
  sku: null,
  quantity: 1,
  unit_price: unit,
  total: unit,
  auto: true,
});

const result = (installation: BuildResult["installation"]): BuildResult =>
  ({
    builder: "cctv",
    status: "ok",
    suggested_system: "analog",
    addon_offers: [],
    answers: {} as BuildResult["answers"],
    lines: [line(1, 4000), line(2, 6000)],
    checks: [],
    swaps: [],
    storage: null,
    installation,
    totals: {
      currency: "BDT",
      items: 10000,
      installation: installation.amount,
      total: 10000 + (installation.amount ?? 0),
    },
    survey: { mode: "off", fee: null },
    actions: [],
    quote: { priced_at: "2026-12-16T00:00:00.000Z", note: { en: "n", bn: "ন" } },
  }) as BuildResult;

type Contact = { installAsk?: ReturnType<typeof createElement> };
/** What the pages put next to the installation line (issue 610: the request form's button). */
const ASK: Contact = { installAsk: createElement("span", { "data-testid": "installation-ask" }) };
const provide = (locale: "en" | "bn", node: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale,
      messages: { builder: (locale === "bn" ? bn : en).builder },
      children: node,
    }),
  );
const render = (r: BuildResult, locale: "en" | "bn", contact: Contact = {}) =>
  provide(locale, createElement(PackageSummary, { result: r, title: "Your package", ...contact }));
const review = (r: BuildResult, locale: "en" | "bn", contact: Contact = {}) =>
  provide(
    locale,
    createElement(ReviewStep, { result: r, go: () => {}, actions: null, ...contact }),
  );

const PHONE: BuildResult["installation"] = {
  mode: "phone",
  amount: null,
  extras: [],
  quoted_separately: [],
};
const BAND: BuildResult["installation"] = {
  mode: "band",
  amount: 1500,
  extras: [],
  quoted_separately: [],
};

describe("installation priced over the phone", () => {
  it("the summary says the price is confirmed over the phone, with no amount, EN and বাংলা", () => {
    const html = render(result(PHONE), "en");
    expect(html).toContain("Installation: price confirmed over the phone");
    expect(html).not.toContain("Installation (by package value)");
    // The total is the parts only: the subtotal and the total are the same amount.
    const totals = [...html.matchAll(/৳\s?([\d,]+)/g)].map((m) => m[1]);
    expect(html).toMatch(/data-testid="package-total"[^>]*>[^<]*10,000/);
    expect(totals).not.toContain("1,500");
    const bangla = render(result(PHONE), "bn");
    expect(bangla).toContain(bn.builder.installationPhone);
    expect(bn.builder.installationPhone).toMatch(/[ঀ-৿]/);
  });

  it("by price bands the summary is as before: the band amount and the total with it", () => {
    const html = render(result(BAND), "en");
    expect(html).toContain("Installation (by package value)");
    expect(html).not.toContain("price confirmed over the phone");
    expect(html).toMatch(/data-testid="package-total"[^>]*>[^<]*11,500/);
  });

  it("Talk to an engineer opens the request form next to the installation line (summary, Quick quote, review; issue 610)", () => {
    const quickQuote = provide(
      "en",
      createElement(QuickQuote, {
        initial: result(PHONE),
        builderHref: "/package-builder/cctv",
        contact: "tel:+8809611000000",
      }),
    );
    const shell = provide(
      "en",
      createElement(BuilderShell, {
        initialState: { ...DEFAULT_STATE, step: 7 },
        initialResult: result(PHONE),
        fromLink: false,
        contact: "tel:+8809611000000",
        whatsapp: null,
        pageUrl: "https://shop.test/package-builder/cctv",
      }),
    );
    expect(render(result(PHONE), "en", ASK)).toContain('data-testid="installation-ask"');
    for (const html of [quickQuote, shell]) {
      expect(html).toContain('data-testid="installation-ask"');
      expect(html).toContain('aria-haspopup="dialog"');
      expect(html).toContain("Talk to an engineer");
      // The interim hotline and WhatsApp buttons of issue 1328 are gone.
      expect(html).not.toContain("installation-call");
    }
    expect(review(result(PHONE), "en", ASK)).toContain('data-testid="installation-ask"');
    expect(
      render(result(PHONE), "bn", {
        installAsk: createElement("span", null, bn.builder.talkEngineer),
      }),
    ).toContain(bn.builder.talkEngineer);
  });

  it("by price bands nothing is asked next to the installation line", () => {
    for (const html of [render(result(BAND), "en", ASK), review(result(BAND), "en", ASK)]) {
      expect(html).not.toContain("installation-ask");
    }
  });

  it("the builder pages take the hotline and WhatsApp from the business settings", async () => {
    const { builderContact } = await import("../src/lib/builder/page.ts");
    business = { hotline: "09611-123456", whatsapp: "01712345678" };
    const filled = await builderContact("en");
    expect(filled.contact).toMatch(/^tel:/);
    expect(filled.whatsapp).toBe("https://wa.me/8801712345678");
    business = { hotline: "  ", whatsapp: "" };
    expect(await builderContact("en")).toMatchObject({ hotline: null, whatsapp: null });
    business = null;
    expect(await builderContact("en")).toMatchObject({ hotline: null, whatsapp: null });
  });

  it("review step: a paid survey is still offered while installation is priced over the phone, with no fee", () => {
    // No `window` here (a server render): the WhatsApp text links the page URL it is given (issue 1519).
    const shell = (r: BuildResult) =>
      provide(
        "en",
        createElement(BuilderShell, {
          initialState: { ...DEFAULT_STATE, step: 7 },
          initialResult: r,
          fromLink: false,
          contact: "tel:+8809611000000",
          whatsapp: "https://wa.me/8801700000000",
          pageUrl: "https://shop.test/package-builder/cctv",
        }),
      );
    const paid = (installation: BuildResult["installation"]): BuildResult => ({
      ...result(installation),
      survey: { mode: "paid", fee: installation.mode === "band" ? 1500 : null },
    });
    const phone = shell(paid(PHONE));
    expect(phone).toContain(encodeURIComponent("https://shop.test/package-builder/cctv?p="));
    expect(phone).toContain('data-testid="survey-button"');
    expect(phone).toContain("Ask for a site survey");
    expect(phone).not.toMatch(/Ask for a site survey \(/);
    expect(phone).toContain('data-testid="installation-ask"');
    // By bands the fee is shown as before; a free survey stays free.
    expect(shell(paid(BAND))).toMatch(/Ask for a site survey \(.*1,500/);
    expect(shell({ ...paid(PHONE), survey: { mode: "free", fee: null } })).toContain(
      "Ask for a free site survey",
    );
    expect(shell({ ...paid(PHONE), survey: { mode: "off", fee: null } })).not.toContain(
      'data-testid="survey-button"',
    );
  });

  it("surveyLabelKey: free, paid with a fee, paid by phone, otherwise none", () => {
    const of = (survey: BuildResult["survey"], mode: "band" | "phone") =>
      surveyLabelKey({ survey, installation: { ...BAND, mode } });
    expect(of({ mode: "free", fee: null }, "phone")).toEqual({ key: "surveyFree", fee: null });
    expect(of({ mode: "paid", fee: 1500 }, "band")).toEqual({ key: "surveyPaid", fee: 1500 });
    expect(of({ mode: "paid", fee: null }, "phone")).toEqual({ key: "surveyAsk", fee: null });
    expect(of({ mode: "paid", fee: null }, "band")).toBeNull();
    expect(of({ mode: "off", fee: null }, "phone")).toBeNull();
    expect(surveyLabelKey(null)).toBeNull();
  });

  it("a paid survey is offered without its fee while installation is priced over the phone", () => {
    const paidNoFee = { ...result(PHONE), survey: { mode: "paid", fee: null } } as BuildResult;
    expect(surveyOffered([paidNoFee])?.fee).toBeNull();
    // By bands a paid survey with no fee is still not offered.
    const bandsPaidNoFee = { ...result(BAND), survey: { mode: "paid", fee: null } } as BuildResult;
    expect(surveyOffered([bandsPaidNoFee])).toBeNull();
    expect(en.builder.surveyAsk).not.toMatch(/৳|\{fee\}/);
    expect(bn.builder.surveyAsk).not.toMatch(/৳|\{fee\}/);
  });

  it("no builder copy promises a response time, EN or বাংলা", () => {
    // "In 3 minutes" is how long building takes, not an answer time; any promise to call,
    // reply, confirm or visit "within / in N hours / minutes / days" is.
    const promise =
      /(call|reply|respond|contact|reach|visit|confirm|answer)[^.!?]*(within|in \d|\d+\s*(hours?|minutes?|days?)|same day|next day)|(ঘণ্টা|ঘন্টা|মিনিট|দিন)\S*\s*(এর|র)?\s*মধ্যে|ঘণ্টার মধ্যে/i;
    for (const [name, messages] of [
      ["en", en],
      ["bn", bn],
    ] as const) {
      for (const [key, value] of Object.entries(messages.builder)) {
        if (typeof value !== "string") continue;
        expect([name, key, promise.test(value)], `${name}.${key}: ${value}`).toEqual([
          name,
          key,
          false,
        ]);
      }
    }
  });
});
