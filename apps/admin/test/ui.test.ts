import { describe, expect, it } from "vitest";
import {
  counterTone,
  fuzzyMatch,
  highlight,
  insertRow,
  isDirty,
  isPaletteShortcut,
  moveActive,
  parseRecent,
  pushRecent,
  rankBy,
  removeRow,
} from "../src/lib/ui.ts";

describe("fuzzyMatch", () => {
  it("matches a substring, case and accents ignored, and marks it", () => {
    expect(fuzzyMatch("Dome Camera 4MP", "camera")?.ranges).toEqual([[5, 11]]);
    expect(fuzzyMatch("Café", "cafe")?.ranges).toEqual([[0, 4]]);
  });

  it("matches letters in order, and refuses letters out of order", () => {
    expect(fuzzyMatch("Add product", "adpr")).not.toBeNull();
    expect(fuzzyMatch("Orders", "sro")).toBeNull();
  });

  it("ranks a word start and a run above scattered letters", () => {
    const ranked = rankBy(["Promotions", "Products", "Apps"], "pro", (x) => x).map((r) => r.item);
    expect(ranked.slice(0, 2).sort()).toEqual(["Products", "Promotions"]);
    expect(rankBy(["x Settings", "Settings"], "set", (x) => x)[0]!.item).toBe("Settings");
  });

  it("keeps the order when the query is empty", () => {
    expect(rankBy(["b", "a"], " ", (x) => x).map((r) => r.item)).toEqual(["b", "a"]);
  });
});

describe("highlight", () => {
  it("splits a label into plain and matched parts", () => {
    expect(highlight("Orders", [[0, 2]])).toEqual([
      { text: "Or", hit: true },
      { text: "ders", hit: false },
    ]);
  });
});

describe("moveActive", () => {
  it("wraps with the arrows and jumps with Home and End", () => {
    expect(moveActive(-1, "ArrowDown", 3)).toBe(0);
    expect(moveActive(2, "ArrowDown", 3)).toBe(0);
    expect(moveActive(0, "ArrowUp", 3)).toBe(2);
    expect(moveActive(1, "End", 3)).toBe(2);
    expect(moveActive(1, "Home", 3)).toBe(0);
    expect(moveActive(4, "x", 3)).toBe(2);
    expect(moveActive(0, "ArrowDown", 0)).toBe(-1);
  });
});

describe("isPaletteShortcut", () => {
  const key = (over: Partial<Parameters<typeof isPaletteShortcut>[0]>) =>
    isPaletteShortcut({
      key: "k",
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      ...over,
    });
  it("is ⌘K or Ctrl+K only", () => {
    expect(key({ metaKey: true })).toBe(true);
    expect(key({ ctrlKey: true, key: "K" })).toBe(true);
    expect(key({})).toBe(false);
    expect(key({ ctrlKey: true, shiftKey: true })).toBe(false);
  });
});

describe("list editor rows", () => {
  it("adds an empty row below and focuses it", () => {
    expect(insertRow(["a", "b"], 0)).toEqual({ items: ["a", "", "b"], focus: 1 });
  });
  it("removes a row and focuses the one above", () => {
    expect(removeRow(["a", "b", "c"], 2)).toEqual({ items: ["a", "b"], focus: 1 });
    expect(removeRow(["a", "b"], 0)).toEqual({ items: ["b"], focus: 0 });
    expect(removeRow(["a"], 0)).toEqual({ items: [], focus: -1 });
  });
});

describe("isDirty and counterTone", () => {
  it("compares values", () => {
    expect(isDirty({ a: 1 }, { a: 1 })).toBe(false);
    expect(isDirty({ a: 1 }, { a: 2 })).toBe(true);
  });
  it("warns past the soft limit and errs past the hard one", () => {
    expect(counterTone(50, 60, 70)).toBe("normal");
    expect(counterTone(61, 60, 70)).toBe("warning");
    expect(counterTone(71, 60, 70)).toBe("danger");
  });
});

describe("recent values", () => {
  it("puts the newest first, once, up to the limit", () => {
    expect(pushRecent(["a", "b", "c"], "b", 3)).toEqual(["b", "a", "c"]);
    expect(pushRecent(["a", "b", "c"], "d", 3)).toEqual(["d", "a", "b"]);
  });
  it("ignores a stored value that is not a list of strings", () => {
    expect(parseRecent(null)).toEqual([]);
    expect(parseRecent("{")).toEqual([]);
    expect(parseRecent('{"a":1}')).toEqual([]);
    expect(parseRecent('["a",2]')).toEqual(["a"]);
  });
});
