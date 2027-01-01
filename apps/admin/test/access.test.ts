import { describe, expect, it } from "vitest";
import { rightsInWords, roleName } from "../src/lib/access.ts";

// Issue 2400: Home's "Your access" names the role and lists its rights in plain words.
describe("roleName", () => {
  it("uses the matrix's name, and makes an unknown role key readable", () => {
    expect(roleName("order_manager")).toBe("Order manager");
    expect(roleName("owner")).toBe("Owner");
    expect(roleName("sales")).toBe("Sales");
    expect(roleName("custom_role")).toBe("Custom role");
  });
});

describe("rightsInWords", () => {
  it("lists each right as a plain sentence in the matrix's order, unknown keys last", () => {
    expect(rightsInWords(["orders.view", "catalogue.view", "new.right"])).toEqual([
      "View products and categories",
      "View orders",
      "new.right",
    ]);
    expect(rightsInWords([])).toEqual([]);
  });
});
