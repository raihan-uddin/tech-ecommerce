import { describe, expect, it } from "vitest";
import { formDetails } from "../src/lib/unsent-checkout.ts";

// What the checkout keeps over a reload (issues 1847, 2106).

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};

describe("the checkout form's details", () => {
  it("everything typed, with the address once all four parts are there", () => {
    expect(
      formDetails(
        form({
          name: "Rahim",
          phone: "01700000000",
          email: "",
          note: "Call first",
          method: "delivery",
          payment: "cod",
          "address.division": "dhaka",
          "address.district": "dhaka",
          "address.area": "mirpur",
          "address.line": "House 1",
          locale: "en",
        }),
      ),
    ).toEqual({
      name: "Rahim",
      phone: "01700000000",
      email: "",
      note: "Call first",
      method: "delivery",
      payment: "cod",
      address: { division: "dhaka", district: "dhaka", area: "mirpur", line: "House 1" },
    });
  });

  it("a half-filled address and a payment not chosen are left out", () => {
    expect(
      formDetails(form({ name: "Rahim", method: "pickup-1", "address.division": "dhaka" })),
    ).toEqual({ name: "Rahim", phone: "", email: "", note: "", method: "pickup-1" });
  });
});
