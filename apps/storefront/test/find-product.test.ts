import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import {
  mayBeProductHandle,
  resetProductHandles,
  setProductHandles,
} from "../src/lib/product-handles.ts";

// findProduct (issue 1484): a segment that cannot be a product handle is never looked up, so
// scanner paths (`/wp-login.php`) never reach the backend; one the catalogue list has still is.

afterEach(() => resetProductHandles());

describe("mayBeProductHandle", () => {
  it("skips segments that cannot be handles", () => {
    for (const segment of ["wp-login.php", "Admin", "x_y", ".env", "a--b", "ক"]) {
      expect(mayBeProductHandle(segment), segment).toBe(false);
    }
    expect(mayBeProductHandle("no-such-product")).toBe(true);
  });

  it("keeps an odd handle the catalogue list has", () => {
    setProductHandles(["odd_handle"]);
    expect(mayBeProductHandle("odd_handle")).toBe(true);
    expect(mayBeProductHandle("other_handle")).toBe(false);
  });

  it("is checked by findProduct before any backend call", () => {
    const source = readFileSync(
      new URL("../src/components/product/ProductPage.tsx", import.meta.url),
      "utf8",
    );
    const body = source.slice(source.indexOf("export async function findProduct"));
    const check = body.indexOf("if (!mayBeProductHandle(handle)) return null;");
    expect(check).toBeGreaterThan(0);
    expect(check).toBeLessThan(body.indexOf("listCategories()"));
    expect(check).toBeLessThan(body.indexOf("getProduct("));
  });
});
