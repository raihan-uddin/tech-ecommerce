import { errorText, MARGIN_REFUSAL } from "../../admin/lib/sdk";
import { coversProduct, mostOff } from "../margin-check";
import { marginRefusal } from "../promotion-margin-guard";

// Issue 352. The whole check on a database: integration-tests/http/margin-check.spec.ts.

describe("mostOff", () => {
  const order = { type: "fixed", value: 500, target_type: "order", allocation: "across" };

  it("a percentage, up to the next taka; `each` reaches a number of units only", () => {
    const pct = { type: "percentage", value: 12.5, allocation: "across" };
    expect(mostOff({ quantity: 1, amount: 500 }, pct, 0)).toBe(63);
    expect(mostOff({ quantity: 3, amount: 800 }, pct, 0)).toBe(300);
    const one = { ...pct, allocation: "each", max_quantity: 1 };
    expect(mostOff({ quantity: 3, amount: 800 }, one, 0)).toBe(100);
  });

  it("a fixed amount for the order: this line's share when it just reaches the minimum", () => {
    expect(mostOff({ quantity: 1, amount: 6000 }, order, 0)).toBe(500);
    expect(mostOff({ quantity: 1, amount: 6000 }, order, 10_000)).toBe(300);
    expect(mostOff({ quantity: 1, amount: 20_000 }, order, 10_000)).toBe(500);
    expect(mostOff({ quantity: 1, amount: 200 }, order, 0)).toBe(200); // never more than the line
  });

  it("a fixed amount for chosen products: all of it, others can reach the minimum", () => {
    const items = { ...order, target_type: "items", target_rules: [{}] };
    expect(mostOff({ quantity: 1, amount: 6000 }, items, 10_000)).toBe(500);
  });

  it("a fixed amount per unit", () => {
    const each = { ...order, value: 50, allocation: "each", max_quantity: 2 };
    expect(mostOff({ quantity: 1, amount: 600 }, each, 0)).toBe(50);
    expect(mostOff({ quantity: 5, amount: 600 }, each, 0)).toBe(100);
  });
});

it("coversProduct reads a request's rules and the saved ones, and needs all of them", () => {
  const product = { id: "p1", type_id: null, categories: [{ id: "c1" }, { id: "c2" }], tags: [] };
  const rule = (attribute: string, operator: string, values: unknown) => ({
    attribute: `items.product.${attribute}`,
    operator,
    values,
  });
  const inCategory = rule("categories.id", "in", [{ value: "c2" }]);
  expect(coversProduct([], product)).toBe(true);
  expect(coversProduct([inCategory], product)).toBe(true);
  expect(coversProduct([rule("id", "eq", "p1")], product)).toBe(true);
  expect(coversProduct([inCategory, rule("id", "in", ["p2"])], product)).toBe(false);
  expect(coversProduct([rule("id", "ne", ["p1"])], product)).toBe(false);
  expect(coversProduct([rule("tags.id", "in", ["t1"])], product)).toBe(false);
  expect(coversProduct([rule("tags.id", "ne", ["t1"])], product)).toBe(true);
  expect(coversProduct([rule("type_id", "in", ["t1"])], product)).toBe(false);
});

it("the admin knows the refusal, in both languages", () => {
  for (const n of [1, 12]) {
    const message = marginRefusal(n);
    expect(message).toMatch(MARGIN_REFUSAL);
    expect(errorText(new Error(message)).bn).toContain(`${n}টি পণ্যের`);
  }
});
