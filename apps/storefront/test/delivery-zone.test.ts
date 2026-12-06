import { describe, expect, it } from "vitest";
import {
  canPickZone,
  DEFAULT_ZONE,
  deliveryFees,
  parseZone,
  zoneFee,
} from "../src/lib/delivery-zone.ts";

// Product page delivery card (issue 906): fees and free delivery come only from the settings.
describe("deliveryFees", () => {
  it("takes the fees the Store API sends", () => {
    expect(
      deliveryFees({ inside_dhaka: 60, outside_dhaka: 120, pickup: 0, free_over: 5000 }),
    ).toEqual({ inside: 60, outside: 120, pickup: 0, freeOver: 5000 });
  });

  it("has no free delivery when free_over is null, missing, zero or invalid", () => {
    for (const free_over of [null, undefined, 0, -1, Number.NaN]) {
      expect(deliveryFees({ inside_dhaka: 60, free_over }).freeOver).toBeNull();
    }
  });

  it("leaves out missing or invalid fees instead of guessing", () => {
    expect(deliveryFees(undefined)).toEqual({ freeOver: null });
    expect(deliveryFees({ inside_dhaka: -5, outside_dhaka: Number.POSITIVE_INFINITY })).toEqual({
      freeOver: null,
    });
  });
});

describe("zones", () => {
  const fees = deliveryFees({ inside_dhaka: 70, outside_dhaka: 130, pickup: 0, free_over: null });

  it("switching the zone switches the fee", () => {
    expect(zoneFee(fees, "inside")).toBe(70);
    expect(zoneFee(fees, "outside")).toBe(130);
  });

  it("reads a stored zone back, anything else is the default", () => {
    expect(parseZone("outside")).toBe("outside");
    expect(parseZone("inside")).toBe("inside");
    expect(DEFAULT_ZONE).toBe("inside");
    for (const raw of [null, undefined, "", "OUTSIDE", "chittagong"]) {
      expect(parseZone(raw)).toBe(DEFAULT_ZONE);
    }
  });

  it("offers the picker only when both zones have a fee", () => {
    expect(canPickZone(fees)).toBe(true);
    expect(canPickZone(deliveryFees({ inside_dhaka: 60 }))).toBe(false);
    expect(canPickZone(deliveryFees({}))).toBe(false);
  });
});
