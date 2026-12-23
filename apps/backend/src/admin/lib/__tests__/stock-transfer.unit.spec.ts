import { transferQuantity } from "../stock-by-location";

describe("stock transfer: the quantity box (issue 317)", () => {
  it("takes a whole number from 1 to what can be moved", () => {
    expect(transferQuantity("1", 6)).toBe(1);
    expect(transferQuantity(" 6 ", 6)).toBe(6);
  });
  it("refuses zero, more than can be moved and anything that is not a whole number", () => {
    for (const bad of ["", "0", "7", "-1", "2.5", "abc"]) {
      expect([bad, transferQuantity(bad, 6)]).toEqual([bad, null]);
    }
    expect(transferQuantity("1", 0)).toBeNull();
  });
});
