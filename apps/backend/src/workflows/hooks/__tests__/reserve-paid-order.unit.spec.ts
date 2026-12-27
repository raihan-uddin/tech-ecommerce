import "@medusajs/medusa/core-flows";
import { reserveStep } from "../reserve-paid-order";

describe("the reservation step that a paid order goes through (issue 1820)", () => {
  it("is still in Medusa's checkout", () => {
    expect(reserveStep().invoke).toEqual(expect.any(Function));
  });

  it("the server does not start when an upgrade took it away", () => {
    const gone = /has no step "reserve-inventory-step" any more/;
    expect(() => reserveStep({ handlers_: new Map() })).toThrow(gone);
    expect(() => reserveStep({})).toThrow(gone);
    expect(() => reserveStep(null)).toThrow(gone);
  });
});
