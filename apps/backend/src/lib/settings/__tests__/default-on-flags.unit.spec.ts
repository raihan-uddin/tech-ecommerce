import { DEFAULT_ON_FLAGS, themeFlagValue, type DefaultOnFlag } from "../schemas";

// The backend's `DefaultOnFlag` type mirrors `DEFAULT_ON_FLAGS` in @technova/clients (the package
// is loaded at runtime, so tsc cannot read the list): keep them equal.
const TYPED: Record<DefaultOnFlag, true> = {
  store_pickup: true,
  wishlist: true,
  compare: true,
  reviews: true,
  qna: true,
  bangla_site: true,
};

describe("default-on theme switches", () => {
  it("the backend type lists exactly the shared DEFAULT_ON_FLAGS", () => {
    expect([...DEFAULT_ON_FLAGS].sort()).toEqual(Object.keys(TYPED).sort());
  });

  it("a saved value wins; a missing one is on for a default-on flag only", () => {
    expect(themeFlagValue({ wishlist: false }, "wishlist")).toBe(false);
    expect(themeFlagValue({}, "wishlist")).toBe(true);
    expect(themeFlagValue(null, "compare")).toBe(true);
    expect(themeFlagValue({}, "shopper_dark_mode")).toBe(false);
  });
});
