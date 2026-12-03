import { paymentShippingError } from "../payment-rule";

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
