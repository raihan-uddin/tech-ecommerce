import { themeTags } from "../theme-flags";

// Issue 2529: which publishes expire the shop's pages at once.
describe("themeTags", () => {
  const theme = (flags: object, palette = "a") => ({ palette, flags });

  it.each(["package_builder", "security_builder", "wishlist", "compare", "bangla_site"])(
    "%s on or off: at once",
    (flag) => {
      const [on, off] = [theme({ [flag]: true }), theme({ [flag]: false })];
      expect(themeTags(off, on)).toEqual(["theme", "theme-switches"]);
      expect(themeTags(on, off)).toEqual(["theme", "theme-switches"]);
      expect(themeTags(on, theme({ [flag]: true }, "b"))).toEqual(["theme"]);
    },
  );

  it("other switches and the look: the old copy while it refreshes", () => {
    const before = theme({ package_builder: true, reviews: true });
    expect(themeTags(before, theme({ package_builder: true, reviews: false }, "b"))).toEqual([
      "theme",
    ]);
  });

  it("nothing published before, or no flags at all", () => {
    expect(themeTags(null, theme({ package_builder: true }))).toEqual(["theme", "theme-switches"]);
    expect(themeTags(null, {})).toEqual(["theme"]);
  });
});
