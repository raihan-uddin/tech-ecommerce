import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bannerValues, fillBannerText } from "../src/lib/banner-copy.ts";

// Home banner copy that names the delivery fees (issue 1544).

const EN =
  "Pay only when you receive your order. Delivery {{delivery.insideDhaka}} inside Dhaka, {{delivery.outsideDhaka}} outside Dhaka.";
const BN =
  "অর্ডার হাতে পেলে তবেই টাকা দিন। ডেলিভারি চার্জ ঢাকার ভেতরে {{delivery.insideDhaka}}, ঢাকার বাইরে {{delivery.outsideDhaka}}।";

describe("bannerValues", () => {
  it("the fees as the shop prints prices: ৳ and Latin digits", () => {
    expect(bannerValues({ inside_dhaka: 80, outside_dhaka: 1200 })).toEqual({
      "delivery.insideDhaka": "৳80",
      "delivery.outsideDhaka": "৳1,200",
    });
    // Not read, or not a fee: no value (never a guess).
    expect(bannerValues(undefined)).toEqual({
      "delivery.insideDhaka": undefined,
      "delivery.outsideDhaka": undefined,
    });
    expect(bannerValues({ inside_dhaka: -1 })["delivery.insideDhaka"]).toBeUndefined();
    // An option without a price: the API sends null, which is not ৳0.
    expect(bannerValues({ inside_dhaka: null as never, outside_dhaka: 0 })).toEqual({
      "delivery.insideDhaka": undefined,
      "delivery.outsideDhaka": "৳0",
    });
  });
});

describe("fillBannerText", () => {
  const fees = bannerValues({ inside_dhaka: 70, outside_dhaka: 130 });

  it("fills the fees in English and Bangla", () => {
    expect(fillBannerText(EN, fees)).toBe(
      "Pay only when you receive your order. Delivery ৳70 inside Dhaka, ৳130 outside Dhaka.",
    );
    expect(fillBannerText(BN, fees)).toBe(
      "অর্ডার হাতে পেলে তবেই টাকা দিন। ডেলিভারি চার্জ ঢাকার ভেতরে ৳70, ঢাকার বাইরে ৳130।",
    );
  });

  it("no fees: the sentence that names them is left out, never a raw placeholder", () => {
    const none = bannerValues(undefined);
    expect(fillBannerText(EN, none)).toBe("Pay only when you receive your order.");
    expect(fillBannerText(BN, none)).toBe("অর্ডার হাতে পেলে তবেই টাকা দিন।");
    // One fee missing is enough to drop the sentence.
    expect(fillBannerText(EN, bannerValues({ inside_dhaka: 70 }))).toBe(
      "Pay only when you receive your order.",
    );
    // An unknown key is not printed either.
    expect(fillBannerText("Call {{contact.hotline}} now.", fees)).toBeUndefined();
  });

  it("text without placeholders is unchanged; one-word dots do not split it", () => {
    expect(fillBannerText("  H.265 cameras. Watch from your phone ", fees)).toBe(
      "  H.265 cameras. Watch from your phone ",
    );
    expect(fillBannerText("H.265 from {{delivery.insideDhaka}}.", fees)).toBe("H.265 from ৳70.");
  });
});

describe("client copy (issue 1544)", () => {
  it("no client's banner copy types a fee amount", () => {
    const ids = readdirSync("../../clients").filter((id) =>
      existsSync(`../../clients/${id}/client.json`),
    );
    expect(ids.length).toBeGreaterThan(1);
    for (const id of ids) {
      const home = JSON.stringify(
        (JSON.parse(readFileSync(`../../clients/${id}/client.json`, "utf8")) as { home?: object })
          .home ?? {},
      );
      expect([id, home.match(/৳\s*[0-9০-৯]/g)]).toEqual([id, null]);
    }
  });
});
