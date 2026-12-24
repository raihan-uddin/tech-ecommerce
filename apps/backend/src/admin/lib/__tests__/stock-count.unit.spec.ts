import {
  countCsv,
  difference,
  isCsvFile,
  movedSince,
  problemText,
  raisesStock,
  recountAfter,
  remaining,
  websiteText,
} from "../stock-count";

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

  it("says when customers see the count: not at a location the shop does not sell from (issue 1674)", () => {
    const at = (...locations: string[]) => ({
      not_sold: ["Store room"],
      changes: locations.map((location, i) => ({
        line: i + 2,
        sku: `CAM-${i}`,
        title: "Camera",
        location,
        from: 1,
        to: 2,
      })),
    });
    expect(websiteText(at("Showroom")).en).toBe("The website shows the new stock right away.");
    expect(websiteText(at("Store room")).en).toMatch(/^The website does not change/);
    expect(websiteText(at("Showroom", "Store room")).en).toContain(
      "except at locations marked “Not sold in the shop”",
    );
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
    ].map((c) => ({ ...c, title: "", from: 1 }));
    const left = (line: number) => ({ line, sku: "", location: "", problem: "stock_busy" });
    expect(countCsv(remaining(changes, [left(3), left(4)]))).toBe(
      'sku,location,quantity\n"B,""1""",Showroom,0\nA,"Godown, 2nd floor",7\n',
    );
    // Moved, or perhaps saved: the old counted number must not be offered again.
    const again = (line: number, problem: string) => ({ ...left(line), problem });
    expect(
      countCsv(remaining(changes, [again(2, "stock_changed"), again(3, "maybe_applied"), left(4)])),
    ).toBe('sku,location,quantity\nA,"Godown, 2nd floor",7\n');
    expect(problemText("stock_changed").en).toMatch(/count it again/);
  });

  const row = (sku: string, from: number, to: number, location = "Showroom") => ({
    line: 2,
    sku,
    title: "",
    location,
    from,
    to,
  });

  it("finds the rows whose stock moved since the first preview (issue 1726)", () => {
    // A: 8 in stock, counted 9, two sold. C: one received, so stock now equals the old count
    const first = [row("A", 8, 9), row("B", 5, 4), row("C", 8, 9), row("A", 3, 9, "Godown")];
    // (or an apply that timed out saved it). D: no longer sold, so neither changed nor correct.
    first.push(row("D", 1, 2));
    const now = {
      changes: [row("A", 6, 9), row("B", 5, 4), row("A", 3, 9, "Godown")],
      correct: [{ sku: "C", location: "Showroom" }],
    };
    const left = (sku: string, problem: string) => ({
      line: 2,
      sku,
      location: "Showroom",
      problem,
    });
    expect(movedSince(first, now)).toEqual([
      left("A", "stock_changed"),
      left("C", "maybe_applied"),
      left("D", "stock_changed"),
    ]);
    expect(movedSince(first, { changes: first, correct: [] })).toEqual([]);
  });

  it("keeps the count-again list until a later count applies the product (issue 1726)", () => {
    const left = (sku: string, problem: string, location = "Showroom") => ({
      line: 2,
      sku,
      location,
      problem,
    });
    const list = [
      left("A", "stock_changed"),
      left("A", "stock_changed", "Godown"),
      left("B", "stock_changed"),
      left("C", "stock_changed"),
    ];
    // A was written in the showroom only, B moved again, C stayed locked, D is new.
    const changes = [row("A", 6, 7), row("B", 5, 4), row("C", 5, 4), row("D", 5, 4)];
    const after = recountAfter(list, changes, [
      left("B", "maybe_applied"),
      left("C", "stock_busy"),
      left("D", "stock_changed"),
    ]);
    expect(after).toEqual([
      left("A", "stock_changed", "Godown"),
      left("C", "stock_changed"),
      left("B", "maybe_applied"),
      left("D", "stock_changed"),
    ]);
    expect(recountAfter(list, [row("E", 1, 2)], [])).toEqual(list);
    // Counted again and already correct: only that product, at that location, leaves the list.
    expect(recountAfter(list, [{ sku: "A", location: "Godown" }], [])).toEqual([
      list[0],
      list[2],
      list[3],
    ]);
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
