import { describe, expect, it } from "vitest";
import {
  buildCategoryTree,
  searchTabCategories,
  type CategoryRecord,
} from "../src/lib/catalog/categories.ts";

const record = (handle: string, parent: string | null, rank: number): CategoryRecord => ({
  id: `c_${handle}`,
  name: handle,
  handle,
  parent_category_id: parent ? `c_${parent}` : null,
  rank,
  description: null,
  metadata: null,
});

// Issue 979 (T-04 198:4935): the search page's tabs are sub-categories with results.
describe("searchTabCategories", () => {
  const tree = buildCategoryTree(
    [
      record("cameras", null, 0),
      record("ip", "cameras", 1),
      record("hd", "cameras", 2),
      record("recorders", null, 3),
      record("nvr", "recorders", 4),
      record("cables", null, 5),
    ],
    "en",
  );
  const tabs = (...withResults: string[]) =>
    searchTabCategories(tree, (c) => withResults.includes(c.handle)).map((c) => c.handle);

  it("lists the sub-categories that have results, in menu order", () => {
    expect(tabs("recorders", "nvr", "cameras", "hd", "ip")).toEqual(["ip", "hd", "nvr"]);
  });

  it("leaves out categories without results", () => {
    expect(tabs("cameras", "ip")).toEqual(["ip"]);
    expect(tabs()).toEqual([]);
  });

  it("uses the top-level category when none of its children has results", () => {
    expect(tabs("cameras", "cables")).toEqual(["cameras", "cables"]);
  });
});
