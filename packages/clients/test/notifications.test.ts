import { describe, expect, it } from "vitest";
import {
  emailOff,
  emailOverrideNeeded,
  nextReviewRequestSince,
  reviewRequestSince,
  escapeHtml,
  previewNotification,
  renderHtmlTemplate,
  resolveEmail,
  resolveTextChannel,
  reviewRequestDays,
  smsSegments,
  type BuiltinEmail,
  type NotificationsSettings,
} from "../src/notifications.ts";
import { validateSetting } from "../src/settings.ts";

const builtin: BuiltinEmail = { subject: "Built in", html: "<p>Built</p>", text: "Built" };

const saved = (body: { en: string; bn: string }, enabled = true): NotificationsSettings => ({
  templates: {
    order_placed: {
      sms: { enabled, body },
      email: {
        enabled: true,
        subject: { en: "", bn: "" },
        body: { en: "", bn: "" },
      },
    },
  },
});

describe("notification templates (issue 368)", () => {
  it("counts GSM-7 and UCS-2 segments, including the edges", () => {
    expect(smsSegments("")).toMatchObject({
      encoding: "gsm7",
      length: 0,
      segments: 0,
      limit: 160,
      concatenated: false,
    });
    for (const n of [1, 154, 160]) {
      expect(smsSegments("a".repeat(n))).toMatchObject({
        encoding: "gsm7",
        length: n,
        segments: 1,
        limit: 160,
        concatenated: false,
      });
    }
    expect(smsSegments("a".repeat(161))).toMatchObject({
      encoding: "gsm7",
      length: 161,
      segments: 2,
      limit: 153,
      concatenated: true,
    });
    expect(smsSegments("a".repeat(306)).segments).toBe(2);
    expect(smsSegments("a".repeat(307)).segments).toBe(3);
    // Extension characters (braces) are two septets. 80 braces = 160 = one SMS.
    expect(smsSegments("{".repeat(80))).toMatchObject({
      encoding: "gsm7",
      length: 160,
      segments: 1,
      concatenated: false,
    });
    expect(smsSegments("{".repeat(81))).toMatchObject({
      encoding: "gsm7",
      length: 162,
      segments: 2,
      limit: 153,
      concatenated: true,
    });
    for (const n of [1, 67, 68, 70]) {
      expect(smsSegments("ক".repeat(n))).toMatchObject({
        encoding: "ucs2",
        length: n,
        segments: 1,
        limit: 70,
        concatenated: false,
      });
    }
    expect(smsSegments("ক".repeat(71))).toMatchObject({
      encoding: "ucs2",
      length: 71,
      segments: 2,
      limit: 67,
      concatenated: true,
    });
    expect(smsSegments("ক".repeat(134)).segments).toBe(2);
    expect(smsSegments("ক".repeat(135)).segments).toBe(3);
    // One character outside GSM-7 switches the whole message, including ৳.
    expect(smsSegments("Hello ক")).toMatchObject({ encoding: "ucs2", length: 7, segments: 1 });
    expect(smsSegments("Total ৳12,500").encoding).toBe("ucs2");
  });

  it("refuses an unknown variable and escapes HTML in the template and the values", () => {
    const bad = validateSetting("notifications", {
      templates: {
        order_placed: {
          email: {
            enabled: true,
            subject: { en: "Hi {hack}", bn: "" },
            body: { en: "", bn: "" },
          },
        },
      },
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toMatch(/unknown variable \{hack\}/);
    const escaped = escapeHtml(`<b class="x">&'</b>`);
    expect(escaped).toBe("&#60;b class=&#34;x&#34;&#62;&#38;&#39;&#60;/b&#62;");
    expect(escaped).not.toContain("<");
    const html = renderHtmlTemplate("Hello {customer_name}\n<script>", {
      customer_name: `<b>x</b>`,
    });
    expect(html).toBe("<p>Hello &#60;b&#62;x&#60;/b&#62;<br>&#60;script&#62;</p>");
    expect(html).not.toContain("<b>");
    expect(html).not.toContain("<script>");
  });

  it("keeps the built-in email when nothing is saved, and sends nothing when email is off", () => {
    expect(resolveEmail(null, "order_placed", "en", {}, builtin)).toBe(builtin);
    expect(resolveEmail({ templates: {} }, "order_placed", "en", {}, builtin)).toBe(builtin);
    expect(resolveEmail(saved({ en: "", bn: "" }), "order_placed", "en", {}, builtin)).toBe(
      builtin,
    );
    const off: NotificationsSettings = {
      templates: {
        order_placed: {
          email: { enabled: false, subject: { en: "x", bn: "" }, body: { en: "y", bn: "" } },
        },
      },
    };
    expect(resolveEmail(off, "order_placed", "en", {}, builtin)).toBeNull();
    expect(resolveTextChannel(off, "order_placed", "sms", "en", {})).toBeNull();
    expect(resolveTextChannel({ templates: {} }, "order_placed", "sms", "en", {})).toBeNull();
    // Bangla-only wording does not change the English email.
    const bnOnly: NotificationsSettings = {
      templates: {
        order_placed: {
          email: {
            enabled: true,
            subject: { en: "", bn: "অর্ডার {order_no}" },
            body: { en: "  ", bn: "হ্যালো {customer_name}" },
          },
        },
      },
    };
    expect(resolveEmail(bnOnly, "order_placed", "en", { order_no: "9" }, builtin)).toBe(builtin);
    const bn = resolveEmail(
      bnOnly,
      "order_placed",
      "bn",
      {
        order_no: "9",
        customer_name: "করিম",
      },
      builtin,
    );
    expect(bn?.subject).toBe("অর্ডার 9");
    expect(bn?.text).toBe("হ্যালো করিম");
    expect(bn?.html).toContain("হ্যালো করিম");
  });

  it("previews Bangla with Latin digits and ৳, and counts the filled SMS", () => {
    const value: NotificationsSettings = {
      templates: {
        order_placed: {
          sms: {
            enabled: true,
            body: {
              en: "Order {order_no} total {total}",
              bn: "অর্ডার {order_no} মোট {total}, {customer_name}",
            },
          },
        },
      },
    };
    const bn = previewNotification(value, "order_placed", "sms", "bn");
    expect(bn.text).toBe("অর্ডার 1042 মোট ৳12,500, করিম আহমেদ");
    expect(bn.text).not.toMatch(/[০-৯]/);
    expect(bn.segments).toMatchObject({ encoding: "ucs2", segments: 1 });
    const en = previewNotification(value, "order_placed", "sms", "en");
    expect(en.text).toBe("Order 1042 total ৳12,500");
    expect(en.segments?.encoding).toBe("ucs2");
  });

  it("ESC is not a GSM-7 character, and a two-septet character is never split", () => {
    expect(smsSegments("Hi \u001b").encoding).toBe("ucs2");
    // 152 basic + one extension character: `{` cannot start at septet 153 of the first part.
    expect(smsSegments("a".repeat(152) + "{" + "a".repeat(10))).toMatchObject({
      encoding: "gsm7",
      length: 164,
      segments: 2,
    });
    // 306 septets fit two parts only if nothing is pushed over; here the `{` is, so three.
    const edge = "a".repeat(152) + "{" + "a".repeat(152);
    expect(smsSegments(edge)).toMatchObject({ length: 306, segments: 3 });
    expect(smsSegments("a".repeat(306)).segments).toBe(2);
  });

  it("a reset or invite message must keep its link", () => {
    const save = (event: string, channel: "email" | "sms" | "push", body: string, enabled = true) =>
      validateSetting("notifications", {
        templates: {
          [event]:
            channel === "email"
              ? {
                  email: {
                    enabled,
                    subject: { en: "Reset", bn: "" },
                    body: { en: "", bn: body },
                  },
                }
              : { [channel]: { enabled, body: { en: body, bn: "" } } },
        },
      });
    for (const event of ["password_reset", "staff_password_reset"]) {
      for (const channel of ["email", "sms", "push"] as const) {
        const bad = save(event, channel, "Call the shop");
        expect(bad.ok).toBe(false);
        if (!bad.ok) expect(bad.error).toMatch(/must include \{reset_url\}/);
        expect(save(event, channel, "Open {reset_url}").ok).toBe(true);
        expect(save(event, channel, "   ").ok).toBe(true);
        expect(save(event, channel, "Call the shop", false).ok).toBe(true);
      }
    }
    const invite = save("staff_invite", "sms", "Join us");
    expect(invite.ok).toBe(false);
    if (!invite.ok) expect(invite.error).toMatch(/must include \{invite_url\}/);
    expect(save("staff_invite", "sms", "Join {invite_url}").ok).toBe(true);
    expect(save("order_placed", "sms", "Thanks").ok).toBe(true);
  });

  it("the review request email is off until it is switched on; other emails are on (issue 559)", () => {
    const blank = { en: "", bn: "" };
    const on: NotificationsSettings = {
      templates: { review_request: { email: { enabled: true, subject: blank, body: blank } } },
    };
    for (const nothing of [null, { templates: {} }]) {
      expect(emailOff(nothing, "review_request")).toBe(true);
      expect(emailOverrideNeeded(nothing, "review_request", "en")).toBe("skip");
      expect(resolveEmail(nothing, "review_request", "en", {}, builtin)).toBeNull();
      expect(emailOff(nothing, "order_placed")).toBe(false);
    }
    expect(emailOff(on, "review_request")).toBe(false);
    expect(emailOverrideNeeded(on, "review_request", "bn")).toBe("builtin");
    expect(resolveEmail(on, "review_request", "en", {}, builtin)).toBe(builtin);
  });

  it("the review request's switch-on moment: kept while on, new after off and on (issue 559)", () => {
    const blank = { en: "", bn: "" };
    const value = (enabled: boolean, since?: string): NotificationsSettings => ({
      templates: { review_request: { email: { enabled, subject: blank, body: blank } } },
      ...(since && { review_request_since: since }),
    });
    const now = new Date("2026-12-24T06:00:00.000Z");
    const old = "2026-12-01T06:00:00.000Z";
    expect(nextReviewRequestSince(null, value(true, old), now)).toBe(now.toISOString());
    expect(nextReviewRequestSince(value(false), value(true), now)).toBe(now.toISOString());
    expect(nextReviewRequestSince(value(true, old), value(true), now)).toBe(old);
    expect(nextReviewRequestSince(value(true, old), value(false), now)).toBeUndefined();
    expect(nextReviewRequestSince(value(true, old), { templates: {} }, now)).toBeUndefined();
    expect(reviewRequestSince(value(true, old))).toEqual(new Date(old));
    expect(reviewRequestSince(value(false, old))).toBeNull();
    expect(reviewRequestSince(value(true))).toBeNull();
  });

  it("review request (issue 559): the delay is 1 to 30 whole days, 3 when not set, and the link stays", () => {
    const days = (review_request_days: unknown) =>
      validateSetting("notifications", { templates: {}, review_request_days });
    for (const ok of [1, 3, 30]) expect(days(ok).ok).toBe(true);
    for (const bad of [0, 31, 2.5, "3", null]) expect(days(bad).ok).toBe(false);
    expect(reviewRequestDays(null)).toBe(3);
    expect(reviewRequestDays({ templates: {} })).toBe(3);
    expect(reviewRequestDays({ templates: {}, review_request_days: 7 })).toBe(7);

    const body = (en: string) =>
      validateSetting("notifications", {
        templates: {
          review_request: {
            email: { enabled: true, subject: { en: "Review", bn: "" }, body: { en, bn: "" } },
          },
        },
      });
    const bad = body("Tell us about {product_name}");
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toMatch(/must include \{review_url\}/);
    expect(body("Review {product_name}: {review_url}").ok).toBe(true);
    const html = renderHtmlTemplate("{review_url}", {
      review_url: "https://shop.example.test/cam#product-specs",
    });
    expect(html).toContain('<a href="https://shop.example.test/cam#product-specs">');
  });

  it("renders https URL variables as escaped links and anything else as text", () => {
    expect(
      renderHtmlTemplate("Reset: {reset_url}", { reset_url: "https://shop.example/r?t=a&b=1" }),
    ).toBe(
      '<p>Reset: <a href="https://shop.example/r?t=a&#38;b=1">https://shop.example/r?t=a&#38;b=1</a></p>',
    );
    for (const value of [
      "javascript:alert(1)",
      "http://shop.example/r",
      "data:text/html,<script>alert(1)</script>",
      "not a url",
    ]) {
      const html = renderHtmlTemplate("{product_url}", { product_url: value });
      expect(html).not.toContain("<a");
      expect(html).toBe(`<p>${escapeHtml(value)}</p>`);
    }
    const quote = renderHtmlTemplate("{tracking_url}", {
      tracking_url: 'https://x.example/"><script>alert(1)</script>',
    });
    expect(quote).not.toContain("<script>");
    expect(quote).toMatch(/^<p><a href="https:\/\/x\.example\/[^"<>]*">[^<>]*<\/a><\/p>$/);
    // A non-URL variable that looks like a URL stays text.
    expect(renderHtmlTemplate("{customer_name}", { customer_name: "https://x.example" })).toBe(
      "<p>https://x.example</p>",
    );
    expect(renderHtmlTemplate("{invite_url}", {})).toBe("<p></p>");
  });
});
