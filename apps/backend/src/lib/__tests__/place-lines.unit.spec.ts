import { placeLines } from "../place-lines";

const free = (at: Record<string, Record<string, number>>) =>
  new Map(Object.entries(at).map(([l, parts]) => [l, new Map(Object.entries(parts))]));
const line = (needs: Record<string, number>) => new Map(Object.entries(needs));

describe("placeLines: one line comes from one location (issue 1775)", () => {
  it("2 + 1 in stock: lines of 2 and 1 both fit, in either order", () => {
    const stock = free({ A: { cam: 2 }, B: { cam: 1 } });
    expect(placeLines([line({ cam: 2 }), line({ cam: 1 })], stock).placed).toEqual(["A", "B"]);
    expect(placeLines([line({ cam: 1 }), line({ cam: 2 })], stock).placed).toEqual(["B", "A"]);
  });

  it("2 + 1 in stock: one line of 3 fits nowhere", () => {
    expect(placeLines([line({ cam: 3 })], free({ A: { cam: 2 }, B: { cam: 1 } })).placed).toEqual([
      null,
    ]);
  });

  it("a set only from a location with all its parts", () => {
    const set = line({ cam: 2, cable: 1 });
    expect(placeLines([set], free({ A: { cam: 9 }, B: { cable: 9 } })).placed).toEqual([null]);
    expect(placeLines([set], free({ A: { cam: 9 }, B: { cam: 2, cable: 1 } })).placed).toEqual([
      "B",
    ]);
  });

  it("looks again when the first choice leaves no room for another line", () => {
    // 3 at A first leaves 2 + 2 only one place: 2 at A and 2 at B with 3 at C.
    const stock = free({ A: { cam: 4 }, B: { cam: 3 } });
    const { placed } = placeLines([line({ cam: 3 }), line({ cam: 2 }), line({ cam: 2 })], stock);
    expect(placed).toEqual(["B", "A", "A"]);
  });

  it("a line stays where it is reserved when that works for all", () => {
    const stock = free({ A: { cam: 5 }, B: { cam: 5 } });
    expect(placeLines([line({ cam: 1 })], stock, { prefer: ["B"] }).placed).toEqual(["B"]);
    expect(
      placeLines([line({ cam: 1 })], free({ A: { cam: 5 }, B: {} }), { prefer: ["B"] }).placed,
    ).toEqual(["A"]);
  });

  it("not everything fits: the `first` lines get theirs, then the largest", () => {
    const stock = free({ A: { cam: 3 } });
    const lines = [line({ cam: 3 }), line({ cam: 1 }), line({ cam: 1 })];
    expect(placeLines(lines, stock).placed).toEqual(["A", null, null]);
    const { placed, left } = placeLines(lines, stock, { first: [false, true, true] });
    expect(placed).toEqual([null, "A", "A"]);
    expect(left.get("A")!.get("cam")).toBe(1);
  });

  it("other products do not make a short line slow, nor a cart of many lines", () => {
    const at: Record<string, number> = { short: 1 };
    const lines = [line({ short: 2 })];
    for (let i = 0; i < 60; i++) {
      at[`p${i}`] = 1;
      lines.push(line({ [`p${i}`]: 1 }));
    }
    const started = Date.now();
    const { placed } = placeLines(lines, free({ A: at, B: at, C: at, D: at }));
    expect(placed.filter((p) => p === null)).toHaveLength(1);
    // The worst case of one product: it gives up looking and still answers.
    const many = Array.from({ length: 30 }, () => line({ cam: 2 }));
    placeLines(many, free({ A: { cam: 19 }, B: { cam: 19 }, C: { cam: 19 } }));
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
