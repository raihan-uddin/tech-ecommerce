import { describe, expect, it } from "vitest";
import {
  faqItemVisible,
  faqMatches,
  helpBuilderKey,
  helpPaymentsKey,
  helpSearchKey,
  type HelpFlags,
} from "../src/lib/help-topics.ts";

const on: HelpFlags = {
  notify: true,
  request: true,
  builder: true,
  installation: true,
  emi: true,
};

describe("faq search (issue 851)", () => {
  it("matches English and Bangla without an extra request", () => {
    expect(faqMatches("How much is delivery?", "<p>Inside Dhaka.</p>", "delivery")).toBe(true);
    expect(faqMatches("ডেলিভারি চার্জ কত?", "<p>ঢাকার ভেতরে</p>", "ডেলিভারি")).toBe(true);
    expect(faqMatches("Warranty", "<p>One year</p>", "refund")).toBe(false);
    expect(faqMatches("Anything", "<p>Yes</p>", "  ")).toBe(true);
  });
});

describe("faq lines follow feature flags (issue 851)", () => {
  const stock = "click Notify me when it is back, or Request this product and we will contact you.";
  const stockBn = "স্টকে এলে জানান চাপুন, অথবা পণ্যটির জন্য অনুরোধ করুন।";
  const deliveryBn = "বাক্স ভাঙা থাকলে ডেলিভারি ম্যানকে জানান।";

  it("hides a demand answer only when every demand feature it names is off", () => {
    expect(faqItemVisible("Out of stock", stock, on)).toBe(true);
    expect(faqItemVisible("Out of stock", stock, { ...on, notify: false, request: false })).toBe(
      false,
    );
    expect(faqItemVisible("Out of stock", stock, { ...on, notify: false })).toBe(true);
    expect(faqItemVisible("স্টক", stockBn, { ...on, notify: false, request: false })).toBe(false);
    expect(faqItemVisible("ডেলিভারি", deliveryBn, { ...on, notify: false, request: false })).toBe(
      true,
    );
  });

  it("hides builder and EMI lines when those flags are off", () => {
    expect(faqItemVisible("Builder", "Use the package builder.", { ...on, builder: false })).toBe(
      false,
    );
    expect(faqItemVisible("বিল্ডার", "প্যাকেজ বিল্ডার দিয়ে বানান।", { ...on, builder: false })).toBe(
      false,
    );
    expect(faqItemVisible("Pay", "You can use EMI.", { ...on, emi: false })).toBe(false);
    expect(faqItemVisible("পেমেন্ট", "ইএমআই আছে।", { ...on, emi: false })).toBe(false);
    expect(faqItemVisible("Pay", "Cash on delivery.", { ...on, emi: false })).toBe(true);
  });

  it("uses EMI and installation wording only when those flags are on", () => {
    expect(helpPaymentsKey(false)).toBe("payments");
    expect(helpPaymentsKey(true)).toBe("paymentsEmi");
    expect(helpSearchKey(false)).toBe("searchPlaceholder");
    expect(helpSearchKey(true)).toBe("searchPlaceholderEmi");
    expect(helpBuilderKey(true)).toBe("builder");
    expect(helpBuilderKey(false)).toBe("builderNoInstall");
  });
});
