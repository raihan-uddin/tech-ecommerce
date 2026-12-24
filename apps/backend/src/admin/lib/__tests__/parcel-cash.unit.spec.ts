import { parcelCashText, uncollectedText } from "../parcel-cash";

describe("the cash of each parcel on the order page (#495)", () => {
  const cash = (cod_amount: number | null, sent: number | null = null, uncollected = 0) => ({
    parcels: [{ id: "ful_1", cod_amount, sent }],
    uncollected,
  });
  it.each([
    [cash(25060), "Cash to collect: ৳25,060"],
    [cash(0), "Collect no cash"],
    [cash(0, 0), "Collect no cash"],
    [
      cash(0, 5060),
      "Paid. This parcel was sent out with ৳5,060: if it is not delivered yet, tell the courier to collect nothing.",
    ],
    [cash(null), "Cash to collect: check with the office"],
    [cash(null, 25060), "Cash to collect: check with the office (it was sent out with ৳25,060)"],
  ])("%j", (value, en) => {
    expect(parcelCashText(value, "ful_1")?.en).toBe(en);
    expect(parcelCashText(value, "ful_1")?.bn).toMatch(/[\u0980-\u09ff]/);
  });
  it("test mode shows what the test booking sends", () => {
    const value = {
      parcels: [{ id: "ful_1", cod_amount: null, test_cod_amount: 0, sent: null }],
      uncollected: 0,
    };
    expect(parcelCashText(value, "ful_1", true)?.en).toBe("Collect no cash");
    expect(parcelCashText(value, "ful_1")?.en).toBe("Cash to collect: check with the office");
  });
  it("says nothing before it is known, and names the amount no parcel collects", () => {
    expect(parcelCashText(undefined, "ful_1")).toBeNull();
    expect(uncollectedText(undefined)).toBeNull();
    expect(uncollectedText(cash(0))).toBeNull();
    const text = uncollectedText(cash(0, 0, 25060))!;
    expect(text.en).toContain("৳25,060 is still to be collected");
    expect(text.bn).toContain("৳25,060");
  });
});
