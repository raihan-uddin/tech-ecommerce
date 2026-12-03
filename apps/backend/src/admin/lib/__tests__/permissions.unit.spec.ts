import { hasAll, hasAny } from "../permissions";

const accounts = { role: "accounts", permissions: ["cost.view", "audit.view", "orders.view"] };

describe("permission helpers", () => {
  it("hasAll needs every key", () => {
    expect(hasAll(accounts, "cost.view")).toBe(true);
    expect(hasAll(accounts, "cost.view", "cost.edit")).toBe(false);
  });
  it("hasAny needs one key", () => {
    expect(hasAny(accounts, "cost.edit", "audit.view")).toBe(true);
    expect(hasAny(accounts, "staff.manage")).toBe(false);
  });
  it("nothing is granted before permissions load", () => {
    expect(hasAll(undefined, "orders.view")).toBe(false);
    expect(hasAny(undefined, "orders.view")).toBe(false);
  });
});
