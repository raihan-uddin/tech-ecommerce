import { NextIntlClientProvider } from "next-intl";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import en from "../messages/en.json" with { type: "json" };
import { NothingSimilar, OutOfStockPanel } from "../src/components/stock/Demand.tsx";
import { demandFlags } from "../src/lib/demand.ts";

// The shop's demand switches (admin settings `demand`, issue 323): a form that is off has no
// button on the product page.

// Apostrophes back from their HTML entity, so the messages can be compared as written.
const html = (node: ReactElement) =>
  renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale: "en",
      messages: { stock: en.stock },
      children: node,
    }),
  ).replaceAll("&#x27;", "'");
const panel = (flags: { notify?: boolean; request?: boolean; waiting?: number | null }) =>
  html(
    createElement(OutOfStockPanel, {
      variantId: "v1",
      product: { title: "Camera" },
      sticky: { title: "Camera", thumb: null },
      status: "Out of stock",
      ...flags,
    }),
  );

const { notifyMe, notifyShort, requestCta, requestShort, requestTitle } = en.stock;

describe("demandFlags", () => {
  it("both forms are on until the shop turns one off", () => {
    expect(demandFlags(undefined)).toEqual({ notify: true, request: true });
    expect(demandFlags(null)).toEqual({ notify: true, request: true });
    expect(demandFlags({})).toEqual({ notify: true, request: true });
    expect(demandFlags({ notify_me: false, product_requests: true })).toEqual({
      notify: false,
      request: true,
    });
    expect(demandFlags({ notify_me: true, product_requests: false })).toEqual({
      notify: true,
      request: false,
    });
  });
});

describe("out-of-stock panel follows the demand switches", () => {
  it("shows both actions by default", () => {
    const out = panel({});
    for (const label of [notifyMe, notifyShort, requestCta, requestShort]) {
      expect(out).toContain(label);
    }
    expect(out).toContain(en.stock.outText);
  });

  it("Notify me off: no notify button, request stays", () => {
    const out = panel({ notify: false });
    expect(out).not.toContain(notifyMe);
    expect(out).not.toContain(`>${notifyShort}<`);
    expect(out).toContain(requestCta);
    expect(out).toContain(en.stock.outTextRequest);
    expect(out).not.toContain(en.stock.outText);
  });

  it("requests off: no request button, notify stays", () => {
    const out = panel({ request: false });
    expect(out).toContain(notifyMe);
    expect(out).not.toContain(requestCta);
    expect(out).not.toContain(`>${requestShort}<`);
    expect(out).toContain(en.stock.outTextNotify);
  });

  it("both off: the out-of-stock notice only, no buttons and no sticky bar", () => {
    const out = panel({ notify: false, request: false });
    expect(out).toContain(en.stock.outTitle);
    expect(out).not.toContain("<button");
    expect(out).not.toContain("fixed");
  });

  it("nothing similar: the request offer goes when requests are off", () => {
    const props = { variantId: "v1", product: { title: "Camera" } };
    expect(html(createElement(NothingSimilar, props))).toContain(requestTitle);
    const off = html(createElement(NothingSimilar, { ...props, request: false }));
    expect(off).toContain(en.stock.nothingSimilar);
    expect(off).not.toContain(requestTitle);
    expect(off).not.toContain("<button");
  });
});

describe("waiting count (issue 817)", () => {
  it("shows the shop's count with Notify me", () => {
    expect(panel({ waiting: 5 })).toContain("5 people are waiting for this");
  });

  it("nothing without a count, or when Notify me is off", () => {
    expect(panel({})).not.toContain("waiting for this");
    expect(panel({ waiting: null })).not.toContain("waiting for this");
    expect(panel({ waiting: 5, notify: false })).not.toContain("waiting for this");
  });
});
