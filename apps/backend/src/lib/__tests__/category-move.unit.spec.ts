import { inNewPlace, isInside, placesUnder, ranksToSet, type Place } from "../category-move";

// Issue 391: a, b, c on top; a1, a2 under a.
const at = (id: string, parent: string | null, rank: number): Place => ({
  id,
  name: id,
  handle: id,
  parent_category_id: parent,
  rank,
});
const TREE = [
  at("c", null, 2),
  at("a", null, 0),
  at("a2", "a", 1),
  at("b", null, 1),
  at("a1", "a", 0),
];
const top = ["a", "b", "c"];

const move = (
  id: string,
  parent: string | null,
  position: number | undefined,
  siblings: string[],
  from: string | null = null,
) =>
  inNewPlace(TREE, id, {
    parent_category_id: parent,
    ...(position === undefined ? {} : { position }),
    expected: { parent_category_id: from, siblings },
  });

describe("the place of a moved category", () => {
  it("lists a parent's categories by rank, equal ranks by id", () => {
    expect(placesUnder(TREE, null).siblings).toEqual(top);
    expect(placesUnder([at("y", null, 0), at("x", null, 0)], null).siblings).toEqual(["x", "y"]);
  });

  it("gives the rank for a place among the same siblings, capped at the last one", () => {
    expect(move("c", null, 0, top)).toMatchObject({ kind: "ok", update: { rank: 0 } });
    expect(move("a", null, 99, top)).toMatchObject({ update: { rank: 2 } });
    expect(move("b", null, 1, top)).toMatchObject({ kind: "ok", update: null });
  });

  it("puts it last under another parent when no place is named", () => {
    expect(move("b", "a", undefined, ["a1", "a2"])).toMatchObject({
      update: { parent_category_id: "a", rank: 2 },
    });
    expect(move("a1", null, undefined, top, "a")).toMatchObject({
      update: { parent_category_id: null, rank: 3 },
    });
  });

  it("refuses when somebody moved, added or removed one of them since", () => {
    expect(move("c", null, 0, ["a", "c", "b"]).kind).toBe("changed");
    expect(move("c", null, 0, ["a", "b", "c", "d"]).kind).toBe("changed");
    // The category itself went elsewhere; the new parent is gone.
    expect(move("a1", null, 0, top, null).kind).toBe("changed");
    expect(move("b", "gone", 0, []).kind).toBe("changed");
  });

  it("refuses a place under itself or its own sub-category, and an unknown category", () => {
    expect(move("a", "a", 0, ["a1", "a2"]).kind).toBe("inside_itself");
    expect(move("a", "a1", 0, []).kind).toBe("inside_itself");
    expect(move("nope", null, 0, top).kind).toBe("missing");
  });

  it("knows what is below a category, and stops at a loop already there", () => {
    expect(isInside(TREE, "a", "a1")).toBe(true);
    expect(isInside(TREE, "a", "a")).toBe(true);
    expect(isInside(TREE, "a1", "a")).toBe(false);
    expect(isInside(TREE, "a", null)).toBe(false);
    expect(isInside([at("x", "y", 0), at("y", "x", 0)], "z", "x")).toBe(false);
  });

  it("names the ranks that are not the order staff see", () => {
    expect(ranksToSet(TREE, [null, "a", null])).toEqual([]);
    const gaps = [at("a", null, 0), at("b", null, 5), at("c", null, 5), at("d", "a", 3)];
    expect(ranksToSet(gaps, [null])).toEqual([
      ["b", 1],
      ["c", 2],
    ]);
    expect(ranksToSet(gaps, ["a"])).toEqual([["d", 0]]);
  });
});
