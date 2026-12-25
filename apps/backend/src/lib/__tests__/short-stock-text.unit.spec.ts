import { shortStockText } from "../cart-stock";

const short = (n: number) =>
  shortStockText(new Map(["A", "B", "C", "D", "E"].slice(0, n).map((p, i) => [p, i + 1])));

describe("what staff read when stock is short (issue 1796)", () => {
  it("names up to three products", () => {
    expect(short(1)).toEqual({
      en: "Not enough stock. A: 1 short. Some may be reserved for other orders.",
      bn: "যথেষ্ট স্টক নেই। A: 1টি কম। কিছু স্টক অন্য অর্ডারের জন্য সংরক্ষিত থাকতে পারে।",
    });
    expect(short(3).en).toContain("A: 1 short; B: 2 short; C: 3 short. Some");
  });

  it("counts the rest", () => {
    expect(short(4).en).toContain("C: 3 short and 1 more product. Some");
    expect(short(5).en).toContain("C: 3 short and 2 more products. Some");
    expect(short(5).bn).toContain("C: 3টি কম এবং আরও 2টি পণ্য। কিছু");
  });
});
