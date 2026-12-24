import { errorText } from "../../../admin/lib/sdk";
import { CONNECTORS } from "../../../modules/integrations/catalog";
import { openPaymentMessage, stopsPaymentChecks } from "../open-sessions";

describe("openPaymentMessage", () => {
  it("names the time in Dhaka, rounded up to the minute", () => {
    expect(openPaymentMessage(new Date("2026-12-24T20:05:01Z"))).toBe(
      "A customer may still be paying. Try again after 25 Dec 2026, 02:06.",
    );
    expect(openPaymentMessage(new Date("2026-09-02T08:05:00Z"))).toContain("2 Sep 2026, 14:05.");
  });

  it("is shown in Bangla in the admin", () => {
    const en = openPaymentMessage(new Date("2026-12-24T08:05:00Z"));
    expect(errorText(new Error(en))).toEqual({
      en,
      bn: "কোনো গ্রাহক হয়তো এখনও পেমেন্ট করছেন। 24 ডিসেম্বর 2026, 14:05-এর পরে আবার চেষ্টা করুন।",
    });
  });
});

describe("stopsPaymentChecks", () => {
  const ssl = CONNECTORS.sslcommerz!;
  const saved = { enabled: "on", mode: "live", store_id: "shop1" };
  it.each([
    [{ store_id: null }, true],
    [{ mode: "sandbox" }, true],
    [{ mode: null }, true],
    [{ mode: "live" }, false],
    [{ store_id: "shop2" }, false],
    [{ enabled: "off" }, false],
    [{}, false],
  ])("%j: %s", (changes, stops) => {
    expect(stopsPaymentChecks(ssl, saved, changes)).toBe(stops);
  });
  it("is about payment gateways, and not about a first set-up", () => {
    expect(stopsPaymentChecks(ssl, null, { mode: "live" })).toBe(false);
    expect(stopsPaymentChecks(CONNECTORS.bkash!, { username: "u" }, { username: null })).toBe(true);
    expect(stopsPaymentChecks(CONNECTORS.steadfast!, { mode: "live" }, { mode: "off" })).toBe(
      false,
    );
  });
});
