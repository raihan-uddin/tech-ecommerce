import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CART_DRAWER_KEYS } from "../src/lib/cart-drawer-keys.ts";
import en from "../messages/en.json" with { type: "json" };
import bn from "../messages/bn.json" with { type: "json" };

// The locale layout sends the browser only CART_DRAWER_KEYS of the "cart" messages. A key the
// drawer reads that is not in the list shows as "cart.<key>" on the page (issue 1716), so this
// reads the source of the drawer and of every component it imports.

const DRAWER = new URL("../src/components/cart/CartDrawerHost.tsx", import.meta.url);

/** The drawer and every component file it reaches through relative imports. */
function componentFiles(from: URL, seen = new Map<string, string>()) {
  if (seen.has(from.href) || !existsSync(from)) return seen;
  const source = readFileSync(from, "utf8");
  seen.set(from.href, source);
  for (const [, path] of source.matchAll(/from "(\.[^"]+\.tsx)"/g)) {
    componentFiles(new URL(path!, from), seen);
  }
  return seen;
}

/** What a file reads through useTranslations: the namespaces, and the first argument of each call. */
function reads(source: string) {
  const namespaces: string[] = [];
  const args: string[] = [];
  const hooks = [...source.matchAll(/(?:const (\w+) = )?useTranslations\(([^)]*)\)/g)];
  for (const [, name, namespace] of hooks) {
    namespaces.push(namespace!);
    const calls = source.matchAll(
      new RegExp(`(?<![\\w.])${name}(?:\\.\\w+)?\\(\\s*([^\\s,)]+)`, "g"),
    );
    for (const [, arg] of calls) args.push(arg!);
  }
  return { namespaces, args };
}

describe("cart drawer messages (issue 1716)", () => {
  const files = componentFiles(DRAWER);
  const found = [...files.values()].map(reads);
  const args = found.flatMap((f) => f.args);

  it("follows the drawer into its children", () => {
    const names = [...files.keys()].map((f) => f.split("/").at(-1));
    expect(names).toEqual(
      expect.arrayContaining([
        "CartDrawerHost.tsx",
        "CartLineControls.tsx",
        "FreeDeliveryStrip.tsx",
      ]),
    );
  });

  it("they read only the cart namespace, by literal keys (so this test can see them)", () => {
    expect(new Set(found.flatMap((f) => f.namespaces))).toEqual(new Set(['"cart"']));
    expect(args.filter((a) => !/^"\w+"$/.test(a))).toEqual([]);
  });

  it("every key they read is sent to the browser", () => {
    const keys = [...new Set(args.map((a) => a.slice(1, -1)))];
    expect(keys).toContain("packagePart");
    expect(keys.filter((k) => !(CART_DRAWER_KEYS as readonly string[]).includes(k))).toEqual([]);
  });

  it("every key in the list has a text in English and Bangla", () => {
    for (const cart of [en.cart, bn.cart] as Record<string, unknown>[]) {
      expect(CART_DRAWER_KEYS.filter((k) => !cart[k])).toEqual([]);
    }
  });
});
