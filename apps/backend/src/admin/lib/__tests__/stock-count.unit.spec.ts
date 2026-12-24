import { difference, isCsvFile, problemText, raisesStock, remainingCsv } from "../stock-count";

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
      "stock_changed",
      "stock_busy",
      "write_failed",
      "maybe_applied",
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

  it("the sheet to preview again has only the rows that were not applied (issue 1726)", () => {
    const changes = [
      { line: 2, sku: "A", location: "Showroom", to: 5 },
      { line: 3, sku: 'B,"1"', location: "Showroom", to: 0 },
      { line: 4, sku: "A", location: "Godown, 2nd floor", to: 7 },
    ];
    const left = (line: number) => ({ line, sku: "", location: "", problem: "stock_busy" });
    expect(remainingCsv(changes, [left(3), left(4)])).toBe(
      'sku,location,quantity\n"B,""1""",Showroom,0\nA,"Godown, 2nd floor",7\n',
    );
    // Moved, or perhaps saved: the old counted number must not be offered again.
    const again = (line: number, problem: string) => ({ ...left(line), problem });
    expect(
      remainingCsv(changes, [again(2, "stock_changed"), again(3, "maybe_applied"), left(4)]),
    ).toBe('sku,location,quantity\nA,"Godown, 2nd floor",7\n');
    expect(problemText("stock_changed").en).toMatch(/count it again/);
  });

  it("knows which rows would raise the stock", () => {
    expect(
      [
        { from: 8, to: 9 },
        { from: 9, to: 9 },
        { from: 9, to: 8 },
      ].map(raisesStock),
    ).toEqual([true, false, false]);
  });

  it("accepts CSV files only", () => {
    expect(isCsvFile("count-sheet.CSV")).toBe(true);
    expect(isCsvFile("count-sheet.xlsx")).toBe(false);
  });
});
