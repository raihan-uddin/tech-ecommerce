import { describe, expect, it } from "vitest";
import {
  addressAfter,
  addressOf,
  categoryRights,
  checkContent,
  childrenOf,
  CONTENT_KEYS,
  contentOf,
  contentPatch,
  countBelow,
  detailsErrors,
  detailsPatch,
  emptyFaq,
  filterPageStatus,
  isShown,
  moveBody,
  newParents,
  reordered,
  shopHref,
  type FilterPage,
  type TreeCategory,
} from "../src/lib/categories.ts";

const category = (
  id: string,
  parent: string | null,
  rank: number,
  more: Partial<TreeCategory> = {},
): TreeCategory => ({
  id,
  name: id,
  handle: id,
  parent_category_id: parent,
  rank,
  is_active: true,
  is_internal: false,
  ...more,
});
const TREE = [
  category("network", null, 1),
  category("camera", null, 0),
  category("dome", "camera", 1),
  category("bullet", "camera", 0),
  category("hidden", null, 2, { is_active: false }),
  category("router", "hidden", 0),
];
const ids = (rows: TreeCategory[]) => rows.map((c) => c.id);

describe("the tree", () => {
  it("lists one parent's categories by rank, equal ranks by id as the API does", () => {
    expect(ids(childrenOf(TREE, null))).toEqual(["camera", "network", "hidden"]);
    expect(ids(childrenOf(TREE, "camera"))).toEqual(["bullet", "dome"]);
    expect(ids(childrenOf([category("b", null, 0), category("a", null, 0)], null))).toEqual([
      "a",
      "b",
    ]);
  });

  it("knows each page's address, and what it becomes", () => {
    expect(addressOf(TREE, "dome")).toBe("/camera/dome");
    expect(addressAfter(TREE, "dome", { handle: "domes" })).toBe("/camera/domes");
    expect(addressAfter(TREE, "dome", { parent: "network" })).toBe("/network/dome");
    expect(addressAfter(TREE, "dome", { parent: null })).toBe("/dome");
    expect(countBelow(TREE, "camera")).toBe(2);
    expect(countBelow(TREE, "dome")).toBe(0);
  });

  it("stops at a loop in the data", () => {
    const loop = [category("a", "b", 0), category("b", "a", 0)];
    expect(addressOf(loop, "a")).toBe("/b/a");
  });

  it("is hidden under a hidden category", () => {
    expect(isShown(TREE, "dome")).toBe(true);
    expect(isShown(TREE, "router")).toBe(false);
    expect(isShown([category("a", null, 0, { is_internal: true })], "a")).toBe(false);
  });

  it("offers two levels only: one with sub-categories goes to the top alone", () => {
    expect(newParents(TREE, "dome")).toEqual([null, "network", "hidden"]);
    expect(newParents(TREE, "network")).toEqual(["camera", "hidden"]);
    expect(newParents(TREE, "camera")).toEqual([]);
    const deep = [...TREE, category("mini", "dome", 0)];
    expect(newParents(deep, "dome")).toEqual([null]);
  });

  it("sends a move with what the person saw", () => {
    expect(moveBody(TREE, "dome", { parent: "camera", position: 0 })).toEqual({
      parent_category_id: "camera",
      position: 0,
      expected: { parent_category_id: "camera", siblings: ["bullet", "dome"] },
    });
    expect(moveBody(TREE, "dome", { parent: "network" })).toEqual({
      parent_category_id: "network",
      expected: { parent_category_id: "camera", siblings: [] },
    });
    expect(reordered(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
    expect(reordered(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
  });
});

it("gives the text, not the tree, to who writes content and may publish it", () => {
  expect(categoryRights(["catalogue.edit"])).toEqual({ edit: true, text: true });
  expect(categoryRights(["catalogue.edit_content", "content.publish"])).toEqual({
    edit: false,
    text: true,
  });
  expect(categoryRights(["catalogue.edit_content"])).toEqual({ edit: false, text: false });
});

describe("name and address", () => {
  const saved = { name: "Dome", handle: "dome", shown: true };
  it("sends only what changed", () => {
    expect(detailsPatch(saved, { ...saved, name: " Dome " })).toEqual({});
    expect(detailsPatch(saved, { ...saved, handle: "domes" })).toEqual({ handle: "domes" });
    expect(detailsPatch(saved, { ...saved, shown: false })).toEqual({ is_active: false });
    expect(detailsPatch({ ...saved, shown: false }, saved)).toEqual({
      is_active: true,
      is_internal: false,
    });
  });
  it("asks for a name and an address a browser can open", () => {
    expect(detailsErrors(saved, { ...saved, name: " " })).toEqual({ name: "required" });
    expect(detailsErrors(saved, { ...saved, handle: "" })).toEqual({ handle: "required" });
    expect(detailsErrors(saved, { ...saved, handle: "a/b" })).toEqual({ handle: "characters" });
    expect(detailsErrors(saved, { ...saved, handle: "ক্যামেরা" })).toEqual({});
    const old = { ...saved, handle: "old & odd" };
    expect(detailsErrors(old, { ...old, name: "New" })).toEqual({});
  });
});

describe("the page's text", () => {
  const saved = contentOf({
    description: "Intro",
    metadata: { menu_group: "By type", faqs: [{ q: { en: "Q?" }, a: { en: "A" } }], other: 1 },
  });
  it("reads what is stored, an imported menu group too", () => {
    expect(saved.description).toBe("Intro");
    expect(saved.menu_group).toEqual({ en: "By type", bn: "" });
    expect(saved.faqs).toEqual([{ q: { en: "Q?", bn: "" }, a: { en: "A", bn: "" } }]);
  });
  it("sends a card's own changed keys, and no empty question", () => {
    const form = { ...saved, note: "Offer", name_bn: "ডোম", faqs: [...saved.faqs, emptyFaq()] };
    expect(contentPatch(saved, form, CONTENT_KEYS.text)).toEqual({ name_bn: "ডোম" });
    expect(contentPatch(saved, form, CONTENT_KEYS.menus)).toEqual({ note: "Offer" });
    expect(contentPatch(saved, form, CONTENT_KEYS.seo)).toEqual({});
    const heading = { ...saved, bottom_heading: { en: "How", bn: "" } };
    expect(contentPatch(saved, heading, CONTENT_KEYS.text)).toEqual({
      bottom_heading: { en: "How", bn: "" },
      bottom_text: { en: "", bn: "" },
    });
  });
  it("says which field is wrong", () => {
    expect(checkContent({ seo_title: " Title " })).toEqual({
      ok: true,
      value: { seo_title: "Title" },
    });
    const problems = (patch: Parameters<typeof checkContent>[0]) => {
      const check = checkContent(patch);
      return check.ok ? {} : check.errors;
    };
    expect(problems({ note: "<b>Hi</b>" })).toEqual({ note: "html" });
    expect(problems({ name_bn: "x".repeat(121) })).toEqual({ name_bn: "too_long" });
    expect(problems({ og_image: "ftp://x" })).toEqual({ og_image: "og_image" });
    expect(problems({ faqs: [{ q: { en: "Q?", bn: "" }, a: { en: "", bn: "" } }] })).toEqual({
      "faqs.0.a.en": "both",
    });
    expect(
      problems({ bottom_heading: { en: "How", bn: "" }, bottom_text: { en: "", bn: "" } }),
    ).toEqual({ "bottom_text.en": "both" });
  });
});

it("says what Google does with a filter page", () => {
  const page = (live: boolean, published: boolean) => ({ live, published }) as FilterPage;
  expect(filterPageStatus(page(true, true))).toBe("indexed");
  expect(filterPageStatus(page(true, false))).toBe("noindex");
  expect(filterPageStatus(page(false, true))).toBe("off");
});

it("links to the shop only with a valid host", () => {
  expect(shopHref("shop.example", "/camera/dome")).toBe("https://shop.example/camera/dome");
  expect(shopHref("", "/camera")).toBeNull();
  expect(shopHref("shop.example/x", "/camera")).toBeNull();
});
