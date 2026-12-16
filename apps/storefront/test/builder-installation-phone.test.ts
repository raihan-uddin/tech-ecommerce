import type { BuildResult } from "@technova/clients/builder";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";
import { PackageSummary } from "../src/components/builder/PackageSummary.tsx";
import { surveyOffered } from "../src/lib/builder/packages.ts";
import en from "../messages/en.json" with { type: "json" };
import bn from "../messages/bn.json" with { type: "json" };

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

const render = (r: BuildResult, locale: "en" | "bn") =>
  renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale,
      messages: { builder: (locale === "bn" ? bn : en).builder },
      children: createElement(PackageSummary, { result: r, title: "Your package" }),
    }),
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
