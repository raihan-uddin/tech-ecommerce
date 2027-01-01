import { dhakaInstant, percentOff, saleAmount, saleState } from "../variant-sale";

describe("variant sale helpers (issue 2390)", () => {
  it("reads Dhaka wall-clock times and zoned ISO times, nothing else", () => {
    expect(dhakaInstant("2027-01-12T18:00")?.toISOString()).toBe("2027-01-12T12:00:00.000Z");
    expect(dhakaInstant("2027-01-12T18:00:30")?.toISOString()).toBe("2027-01-12T12:00:30.000Z");
    expect(dhakaInstant("2027-01-12T12:00:00.000Z")?.toISOString()).toBe(
      "2027-01-12T12:00:00.000Z",
    );
    expect(dhakaInstant("2027-01-12T18:00+06:00")?.toISOString()).toBe("2027-01-12T12:00:00.000Z");
    expect(dhakaInstant("2028-02-29T23:59")?.toISOString()).toBe("2028-02-29T17:59:00.000Z");
    for (const bad of [
      "2027-01-12",
      "tomorrow",
      "2027-13-40T99:99",
      "2027-02-30T10:00",
      "2027-02-29T10:00",
      "2027-01-12T24:00",
      "2027-01-12T18:60",
      "2027-02-30T10:00Z",
      "",
      "12/01/2027 18:00",
    ]) {
      expect(dhakaInstant(bad)).toBeNull();
    }
  });

  it("works out the price from a percentage in whole taka", () => {
    expect(saleAmount(5000, { sale_amount: 4321 })).toBe(4321);
    expect(saleAmount(5000, { percent: 10 })).toBe(4500);
    expect(saleAmount(2999, { percent: 15 })).toBe(2549); // 2549.15
    expect(percentOff(5000, 4600)).toBe(8);
    expect(percentOff(null, 4600)).toBeNull();
  });

  it("states: cancelled when not active, then by the dates", () => {
    const now = new Date("2027-01-10T00:00:00Z");
    const list = (over: object) => ({ id: "pl", status: "active", ...over });
    expect(saleState(list({ status: "draft" }), now)).toBe("cancelled");
    expect(saleState(list({ starts_at: "2027-01-11T00:00:00Z" }), now)).toBe("upcoming");
    expect(saleState(list({ ends_at: "2027-01-10T00:00:00Z" }), now)).toBe("ended");
    expect(saleState(list({ starts_at: "2027-01-09T00:00:00Z" }), now)).toBe("current");
    expect(saleState(list({}), now)).toBe("current");
  });
});
