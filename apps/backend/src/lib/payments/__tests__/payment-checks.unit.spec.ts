import { nextStep } from "../payment-checks";

describe("when a payment is asked about (#521)", () => {
  const start = new Date("2026-12-24T00:00:00Z");
  const next = (gateway: "sslcommerz" | "bkash", minutes: number) =>
    (nextStep(gateway, start, start.getTime() + minutes * 60_000).getTime() - start.getTime()) /
    60_000;

  it("5, 15, 30, 60 minutes, then 3, 12, 24, 48 and 72 hours", () => {
    const steps = [0];
    while (steps.at(-1)! < 72 * 60) steps.push(next("sslcommerz", steps.at(-1)!));
    expect(steps.slice(1)).toEqual([5, 15, 30, 60, 180, 720, 1440, 2880, 4320]);
    expect(next("sslcommerz", 9_000)).toBe(4320);
  });

  it("bKash: ten minutes after its payment id has ended", () => {
    expect(next("bkash", 720)).toBe(1450);
    expect(next("bkash", 1450)).toBe(2880);
  });
});
