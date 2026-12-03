import { LAUNCH_PAYMENT_METHODS, paymentShippingError, shippingChoice } from "../payment-rule";

describe("LAUNCH_PAYMENT_METHODS (#625)", () => {
  const types = { delivery: ["shipping"], pickup: ["pickup"] } as const;
  const all = Object.values(LAUNCH_PAYMENT_METHODS)
    .flat()
    .map((m) => m.provider_id);

  it("lists exactly the methods the checkout rule accepts for each shipping choice", () => {
    for (const [shipping, methods] of Object.entries(LAUNCH_PAYMENT_METHODS)) {
      const t = [...types[shipping as keyof typeof types]];
      const listed = methods.map((m) => m.provider_id);
      for (const p of all) {
        expect(paymentShippingError([p], t) === null).toBe(listed.includes(p));
      }
    }
  });

  it("derives the shipping choice from the cart's fulfilment types", () => {
    expect(shippingChoice([])).toBeNull();
    expect(shippingChoice(["shipping"])).toBe("delivery");
    expect(shippingChoice(["pickup"])).toBe("pickup");
    expect(shippingChoice(["pickup", "shipping"])).toBe("delivery");
  });
});

describe("paymentShippingError (#625)", () => {
  it("allows COD with delivery and pay at showroom with pickup", () => {
    expect(paymentShippingError(["pp_system_default"], ["shipping"])).toBeNull();
    expect(paymentShippingError(["pp_showroom_default"], ["pickup"])).toBeNull();
  });

  it("refuses pay at showroom without store pickup", () => {
    expect(paymentShippingError(["pp_showroom_default"], ["shipping"])).toMatch(/store pickup/);
    expect(paymentShippingError(["pp_showroom_default"], [])).toMatch(/store pickup/);
  });

  it("refuses COD with store pickup", () => {
    expect(paymentShippingError(["pp_system_default"], ["pickup"])).toMatch(/home delivery/);
  });
});
