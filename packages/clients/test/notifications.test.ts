import { describe, expect, it } from "vitest";
import {
  escapeHtml,
  previewNotification,
  renderHtmlTemplate,
  resolveEmail,
  resolveTextChannel,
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
});
