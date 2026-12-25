import { inStockText, quantityText } from "../stock-by-location";

describe("stock by location: the quantity box (issue 315)", () => {
  it("takes a whole number from 0 to 1,000,000", () => {
    expect(quantityText("0")).toBe(0);
    expect(quantityText(" 12 ")).toBe(12);
    expect(quantityText("1000000")).toBe(1_000_000);
  });
  it("refuses anything else", () => {
    for (const bad of ["", " ", "-1", "2.5", "1e3", "abc", "1000001", "12345678"]) {
      expect(quantityText(bad)).toBeNull();
    }
  });
});

describe("stock by location: the card's count (issue 1674)", () => {
  it("is singular for one product", () => {
    expect(inStockText(1)).toEqual({ en: "1 product in stock", bn: "1টি পণ্য স্টকে আছে" });
    expect(inStockText(0).en).toBe("0 products in stock");
    expect(inStockText(12).en).toBe("12 products in stock");
  });
});
