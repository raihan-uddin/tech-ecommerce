import { areasFor } from "@technova/ui/areas";
import { describe, expect, it } from "vitest";
import { storedAddressText } from "../src/lib/addresses.ts";
import { areaName } from "../src/lib/area-names.ts";
import { areaOptions } from "../src/components/checkout/useAreas.ts";

// Issue 1283: the upazila / thana list at checkout and in the address book.
describe("area options", () => {
  it("are the district's areas in the page's language, valued by the English name", () => {
    const bn = areaOptions(areasFor, "barguna", "bn");
    expect(bn).toHaveLength(6);
    expect(bn).toContainEqual({ value: "Amtali", label: "আমতলী", alt: "Amtali" });
    expect(areaOptions(areasFor, "dhaka", "en")).toContainEqual({
      value: "Mirpur Model",
      label: "Mirpur Model",
      alt: "মিরপুর মডেল",
    });
    expect(areaOptions(areasFor, "nowhere", "en")).toEqual([]);
  });
});

describe("areaName", () => {
  it("shows a listed area in the page's language and anything else as typed", () => {
    expect(areaName("Dhaka", "Mirpur Model", "bn")).toBe("মিরপুর মডেল");
    expect(areaName("Dhaka", "Mirpur Model", "en")).toBe("Mirpur Model");
    expect(areaName("Dhaka", "Mirpur 10", "bn")).toBe("Mirpur 10");
    expect(areaName(undefined, "Tongi", "bn")).toBe("Tongi");
  });

  it("is used for orders: the confirmation line names the area", () => {
    const order = {
      address_1: "House 12",
      address_2: "Amtali",
      city: "Barguna",
      province: "Barishal",
    };
    expect(storedAddressText(order, "bn", areaName)).toBe("House 12, আমতলী, বরগুনা, বরিশাল");
    expect(storedAddressText({ ...order, address_2: "Old typed area" }, "bn", areaName)).toBe(
      "House 12, Old typed area, বরগুনা, বরিশাল",
    );
    // Without the lookup (client code), the stored English name.
    expect(storedAddressText(order, "bn")).toBe("House 12, Amtali, বরগুনা, বরিশাল");
  });
});
