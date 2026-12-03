import { difference, isCsvFile, problemText } from "../stock-count";

describe("stock count screen (#318)", () => {
  it("every server problem code has its own English and বাংলা text", () => {
    const codes = [
      "unknown_sku",
      "not_published",
      "negative",
      "not_a_whole_number",
      "duplicate_sku",
      "wrong_location",
      "stock_not_tracked",
    ];
    const fallback = problemText("something_new");
    for (const code of codes) {
      const text = problemText(code);
      expect([code, text.en]).not.toEqual([code, fallback.en]);
      expect(text.bn).not.toBe(text.en);
    }
    expect(fallback.bn).toBeTruthy();
  });

  it("shows the difference with a sign", () => {
    expect(difference({ from: 5, to: 8 })).toBe("+3");
    expect(difference({ from: 5, to: 0 })).toBe("−5");
  });

  it("accepts CSV files only", () => {
    expect(isCsvFile("count-sheet.CSV")).toBe(true);
    expect(isCsvFile("count-sheet.xlsx")).toBe(false);
  });
});
