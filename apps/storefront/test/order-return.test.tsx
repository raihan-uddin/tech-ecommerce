import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import { ReturnRequestForm } from "../src/components/account/ReturnRequestForm.tsx";
import { ReturnStates } from "../src/components/track/ReturnStates.tsx";
import {
  RETURN_NOTE_MAX,
  returnBody,
  returnErrors,
  returnResultOf,
} from "../src/lib/order-return.ts";
import { orderReturns, type OrderReturn } from "../src/lib/orders.ts";
import en from "../messages/en.json" with { type: "json" };
import bn from "../messages/bn.json" with { type: "json" };

vi.mock("server-only", () => ({}));

// Customer return request (issue 230): the backend's answers as the storefront reads them, the
// form's fields as the backend takes them, and the form in both languages. The journey is covered
// end to end (account.spec.ts).

const res = (status: number, body: unknown = {}, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

describe("returnResultOf", () => {
  it("maps 200, 400, 404, 409 (with its reason), 429 and anything else", async () => {
    expect(await returnResultOf(res(200, { return: { id: "r", status: "open" } }))).toEqual({
      status: "requested",
    });
    expect(await returnResultOf(res(400))).toEqual({ status: "invalid" });
    expect(await returnResultOf(res(404))).toEqual({ status: "notFound" });
    for (const reason of [
      "not_offered",
      "not_delivered",
      "request_pending",
      "window_closed",
      "request_limit",
      "change_open",
      "nothing_left",
    ]) {
      expect(await returnResultOf(res(409, { code: "return_not_allowed", reason }))).toEqual({
        status: "refused",
        reason,
      });
    }
    expect(await returnResultOf(res(409, { reason: "other" }))).toEqual({ status: "error" });
    expect(await returnResultOf(res(429, {}, { "retry-after": "600" }))).toEqual({
      status: "rate",
      minutes: 10,
    });
    expect(await returnResultOf(res(500))).toEqual({ status: "error" });
  });
});

describe("returnBody", () => {
  const form = (entries: [string, string][]) => {
    const f = new FormData();
    for (const [k, v] of entries) f.append(k, v);
    return f;
  };

  it("takes the ticked items with their quantity, the reason and the trimmed note", () => {
    expect(
      returnBody(
        form([
          ["item", "ordli_1"],
          ["quantity:ordli_1", "2"],
          ["item", "ordli_2"],
          ["quantity:ordli_3", "5"], // not ticked
          ["reason_id", "rr_1"],
          ["note", "  dead on arrival "],
        ]),
      ),
    ).toEqual({
      items: [
        { id: "ordli_1", quantity: 2 },
        { id: "ordli_2", quantity: 1 },
      ],
      reason_id: "rr_1",
      note: "dead on arrival",
    });
  });

  it("is null without an item or a reason; a bad quantity counts as one; the note is capped", () => {
    expect(returnBody(form([["reason_id", "rr_1"]]))).toBeNull();
    expect(returnBody(form([["item", "ordli_1"]]))).toBeNull();
    // Each field left out has its own error.
    expect(returnErrors(form([["reason_id", "rr_1"]]))).toEqual({ item: "required" });
    expect(returnErrors(form([["item", "ordli_1"]]))).toEqual({ reason_id: "required" });
    expect(returnErrors(form([["reason_id", ""]]))).toEqual({
      item: "required",
      reason_id: "required",
    });
    expect(
      returnBody(
        form([
          ["item", "ordli_1"],
          ["reason_id", "rr_1"],
        ]),
      ),
    ).toEqual({ items: [{ id: "ordli_1", quantity: 1 }], reason_id: "rr_1", note: null });
    const odd = returnBody(
      form([
        ["item", "ordli_1"],
        ["quantity:ordli_1", "-3"],
        ["item", "../x"],
        ["reason_id", "rr_1"],
        ["note", "x".repeat(RETURN_NOTE_MAX + 20)],
      ]),
    );
    expect(odd?.items).toEqual([{ id: "ordli_1", quantity: 1 }]);
    expect(odd?.note).toHaveLength(RETURN_NOTE_MAX);
  });
});

describe("ReturnRequestForm", () => {
  const render = (locale: "en" | "bn", items = 2) =>
    renderToStaticMarkup(
      createElement(NextIntlClientProvider, {
        locale,
        messages: { returnRequest: (locale === "bn" ? bn : en).returnRequest },
        children: createElement(ReturnRequestForm, {
          locale,
          items: [
            { id: "ordli_1", title: "Dome camera", returnable_quantity: 2 },
            { id: "ordli_2", title: "Recorder", returnable_quantity: 1 },
          ].slice(0, items),
          reasons: [
            { id: "rr_1", label: locale === "bn" ? "ভুল পণ্য এসেছে" : "Wrong item received" },
          ],
          backHref: "/account/orders/order_1",
          policyCondition: "A test condition of this shop.",
          policyHref: locale === "bn" ? "/bn/warranty" : "/warranty",
          request: async () => ({ status: "idle" as const }),
        }),
      }),
    );

  it("has a labelled field for every input, in English and Bangla", () => {
    const html = render("en");
    expect(html).toContain("<legend");
    expect(html).toContain("Items to return");
    expect(html.match(/type="checkbox"/g)).toHaveLength(2);
    expect(html).not.toContain(` checked=""`);
    // A quantity only where more than one unit can go back, named for its item.
    expect(html.match(/name="quantity:/g)).toHaveLength(1);
    expect(html).toContain("Quantity: Dome camera");
    expect(html).toMatch(/<select[^>]*name="reason_id"[^>]*required/);
    expect(html).toContain(">Choose a reason<");
    expect(html).toContain(">Wrong item received<");
    expect(html).toMatch(/<label for="([^"]+)"[^>]*>Note \(optional\)<\/label>/);
    expect(html).toContain(">Send return request<");
    expect(html).toContain(`href="/account/orders/order_1"`);

    const bangla = render("bn");
    expect(bangla).toContain("যে পণ্য রিটার্ন করবেন");
    expect(bangla).toContain(">রিটার্নের অনুরোধ পাঠান<");
    expect(bangla).toContain(`name="locale" value="bn"`);
  });

  it("links the shop's own policy page above the button, in English and Bangla", () => {
    expect(render("en")).toMatch(
      /A test condition of this shop\..*Please read our <a href="\/warranty"[^>]*>return and warranty policy<\/a> before you send this\..*type="submit"/,
    );
    expect(render("bn")).toMatch(
      /পাঠানোর আগে আমাদের <a href="\/bn\/warranty"[^>]*>রিটার্ন ও ওয়ারেন্টি নীতি<\/a> পড়ে নিন।.*type="submit"/,
    );
  });

  it("ticks the only item of a one-line order", () => {
    expect(render("en", 1)).toContain(` checked=""`);
  });

  it("every message has its Bangla twin", () => {
    expect(Object.keys(bn.returnRequest).sort()).toEqual(Object.keys(en.returnRequest).sort());
  });
});

describe("ReturnStates", () => {
  const STATES = [
    "asked",
    "accepted",
    "received",
    "refund_noted",
    "finished",
    "declined",
    "closed",
  ] as const;
  const render = (locale: "en" | "bn", returns: OrderReturn[]) =>
    renderToStaticMarkup(
      createElement(NextIntlClientProvider, {
        locale,
        messages: { returnRequest: (locale === "bn" ? bn : en).returnRequest },
        children: createElement(ReturnStates, { locale, returns }),
      }),
    );

  it("each state has its own text and the day it was begun, in English and Bangla", () => {
    for (const [locale, m] of [["en", en] as const, ["bn", bn] as const]) {
      const texts = STATES.map((state) => {
        const html = render(locale, [{ state, begun_at: "2026-12-13T20:00:00.000Z" }]);
        expect(html).toContain(m.returnRequest.state[state]);
        expect(html).toContain("14"); // Dhaka's day, Latin digits
        expect(html).not.toMatch(/[০-৯]/);
        return m.returnRequest.state[state];
      });
      expect(new Set(texts).size).toBe(STATES.length);
    }
    expect(render("en", [])).toBe("");
  });

  it("only an accepted return says accepted; asked and accepted both say no refund is confirmed", () => {
    const text = en.returnRequest.state;
    expect(STATES.filter((s) => /accepted/.test(text[s]))).toEqual(["accepted"]);
    expect(text.asked).toMatch(/does not confirm a return or a refund/);
    expect(text.accepted).toMatch(/does not confirm a refund/);
  });

  it("finished says nothing about money (issue 1835)", () => {
    expect(en.returnRequest.state.finished).not.toMatch(/refund|money|paid/i);
    expect(bn.returnRequest.state.finished).not.toMatch(/রিফান্ড|টাকা/);
  });

  it("shows the shop's message as plain text, and no heading without one", () => {
    const one = { state: "declined", begun_at: "2026-12-13T20:00:00.000Z" } as const;
    for (const [locale, m] of [["en", en] as const, ["bn", bn] as const]) {
      expect(render(locale, [one])).not.toContain(m.returnRequest.message);
      const html = render(locale, [{ ...one, message: "<b>Lens</b> scratched" }]);
      expect(html).toContain(m.returnRequest.message);
      expect(html).toContain("&lt;b&gt;Lens&lt;/b&gt; scratched");
    }
  });

  it("leaves out a state it has no text for, and copes with an answer without returns", () => {
    const known = { state: "asked", begun_at: "2026-12-13T20:00:00.000Z" } as const;
    expect(orderReturns({ returns: [{ ...known, state: "new" as "asked" }, known] })).toEqual([
      known,
    ]);
    expect(orderReturns({})).toEqual([]);
  });
});
