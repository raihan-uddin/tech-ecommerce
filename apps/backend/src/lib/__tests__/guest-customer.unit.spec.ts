import { guestCustomer } from "../guest-customer";

describe("guestCustomer (order list stand-in for guests without a customer record)", () => {
  const address = { first_name: "Test", last_name: "Shopper", phone: "01700000000" };

  it("builds name and phone from the shipping address", () => {
    expect(guestCustomer({ shipping_address: address })).toEqual({
      id: null,
      has_account: false,
      email: null,
      first_name: "Test",
      last_name: "Shopper · 01700000000",
      phone: "01700000000",
    });
    expect(
      guestCustomer({ customer: null, shipping_address: { first_name: " ", phone: "0171" } }),
    ).toMatchObject({ first_name: null, last_name: "0171" });
  });

  it("leaves real customers and empty addresses alone", () => {
    expect(guestCustomer({ customer: { id: "cus_1" }, shipping_address: address })).toBeNull();
    expect(guestCustomer({ customer: null, shipping_address: null })).toBeNull();
    expect(guestCustomer({ customer: null, shipping_address: {} })).toBeNull();
  });
});
