import { MATRIX } from "../../../lib/rbac/matrix";
import { newCatalogueHref, prefersNewCatalogue } from "../new-admin";
import type { MyPermissions } from "../permissions";

const ON = { url: "https://panel.shop.example", catalogue_modern: false };
const me = (permissions: string[], new_admin?: MyPermissions["new_admin"]): MyPermissions => ({
  role: "x",
  permissions,
  new_admin,
});

describe("links to the new admin (issue 384)", () => {
  it("are there for every default role that can open its Catalogue", () => {
    for (const [role, { permissions }] of Object.entries(MATRIX.roles)) {
      const href = newCatalogueHref(me(permissions, ON), "prod_1");
      expect([role, href]).toEqual([
        role,
        permissions.includes("catalogue.view")
          ? "https://panel.shop.example/catalogue/products/prod_1"
          : null,
      ]);
    }
  });

  it("are not there for a role without catalogue.view, or before the role is known", () => {
    expect(newCatalogueHref(me(["orders.view"], { ...ON, catalogue_modern: true }))).toBeNull();
    expect(prefersNewCatalogue(me(["orders.view"], { ...ON, catalogue_modern: true }))).toBe(false);
    expect(newCatalogueHref(undefined)).toBeNull();
  });

  it("are not there while the new admin is off, or with a server older than this screen", () => {
    for (const off of [null, undefined]) {
      expect(newCatalogueHref(me(["catalogue.view"], off), "prod_1")).toBeNull();
      expect(prefersNewCatalogue(me(["catalogue.view"], off))).toBe(false);
    }
  });

  it("open the product list without an id, and are preferred only with the flag", () => {
    expect(newCatalogueHref(me(["catalogue.view"], ON))).toBe(
      "https://panel.shop.example/catalogue",
    );
    expect(prefersNewCatalogue(me(["catalogue.view"], ON))).toBe(false);
    expect(prefersNewCatalogue(me(["catalogue.view"], { ...ON, catalogue_modern: true }))).toBe(
      true,
    );
  });
});
