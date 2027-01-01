import { newAdmin } from "../new-admin";

const STOREFRONT_URL = "https://shop.example";

describe("new admin address (issue 384)", () => {
  it.each([undefined, "", "storefront", "storefront,cms", "storefront-admin", "administrator"])(
    "is null while the profile is off: %s",
    (COMPOSE_PROFILES) => {
      // Preferring the new admin does not switch it on.
      const env = { STOREFRONT_URL, COMPOSE_PROFILES, ADMIN_CATALOGUE_MODERN: "on" };
      expect(newAdmin(env)).toBeNull();
    },
  );

  it.each(["admin", "storefront,cms,admin", "storefront, admin"])("is panel. with %s", (p) => {
    expect(newAdmin({ STOREFRONT_URL, COMPOSE_PROFILES: p })).toEqual({
      url: "https://panel.shop.example",
      catalogue_modern: false,
    });
  });

  it.each([undefined, "", "not a url", "http://localhost:3000"])(
    "is null without a public shop address: %s",
    (url) => expect(newAdmin({ STOREFRONT_URL: url, COMPOSE_PROFILES: "admin" })).toBeNull(),
  );

  it("prefers the new admin only with exactly `on`", () => {
    const modern = (value?: string) =>
      newAdmin({ STOREFRONT_URL, COMPOSE_PROFILES: "admin", ADMIN_CATALOGUE_MODERN: value })!
        .catalogue_modern;
    expect([modern("on"), modern("off"), modern(""), modern()]).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });
});
