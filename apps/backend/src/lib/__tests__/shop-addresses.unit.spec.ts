import { readdirSync } from "node:fs";
import { join } from "node:path";
import { isShopPage } from "../shop-addresses";

const APP = join(__dirname, "../../../../storefront/src/app");
const folders = (path: string) =>
  readdirSync(join(APP, path), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^[a-z]/.test(entry.name))
    // A folder with a dot is a file's address: no handle has one.
    .filter((entry) => !entry.name.includes("."))
    .map((entry) => entry.name);

it("knows every page the storefront has itself", () => {
  const own = ["", "[locale]", "(checkout)/[locale]", "(payload)"].flatMap(folders);
  expect(own).toEqual(expect.arrayContaining(["cart", "checkout", "api", "cms"]));
  expect(own.filter((name) => !isShopPage(name))).toEqual([]);
});

it("leaves every other address free", () => {
  for (const free of ["ip-camera", "carts", "apiary", "cart-2"])
    expect(isShopPage(free)).toBe(false);
  expect(isShopPage("Cart")).toBe(true);
});
