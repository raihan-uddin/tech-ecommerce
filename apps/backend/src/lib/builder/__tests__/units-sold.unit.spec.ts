import type { MedusaContainer } from "@medusajs/framework/types";
import {
  cachedUnitsSold,
  countUnitsSold,
  resetUnitsSoldCache,
  UNITS_SOLD_TTL_MS,
} from "../units-sold";

// "N sold" (#1439): the aggregate's window and rules, and its one-hour cache. The rules are run
// against a real database in integration-tests/http/builder-units-sold.spec.ts.

function fakeContainer(rows: { variant_id: string; units: string | number }[] | Error) {
  const raw = jest.fn(async () => {
    if (rows instanceof Error) throw rows;
    return { rows };
  });
  return { raw, container: { resolve: () => ({ raw }) } as unknown as MedusaContainer };
}

describe("units sold (#1439)", () => {
  beforeEach(() => resetUnitsSoldCache());
  afterEach(() => jest.useRealTimers());

  it("counts orders placed in the last N days, up to now", async () => {
    const { raw, container } = fakeContainer([]);
    const now = new Date("2026-12-19T06:00:00Z");
    await countUnitsSold(container, 90, now);
    const [sql, bindings] = raw.mock.calls[0] as unknown as [string, Date[]];
    expect(bindings).toEqual([new Date("2026-09-20T06:00:00Z"), now]);
    expect(sql).toMatch(/o\.created_at >= \?/);
    expect(sql).toMatch(/o\.created_at <= \?/);
  });

  it("skips cancelled, draft and deleted orders, the fee line and returned units", async () => {
    const { raw, container } = fakeContainer([]);
    await countUnitsSold(container, 90);
    const [sql] = raw.mock.calls[0] as unknown as [string];
    expect(sql).toMatch(/o\.status <> 'canceled'/);
    expect(sql).toMatch(/o\.canceled_at is null/);
    expect(sql).toMatch(/o\.is_draft_order = false/);
    expect(sql).toMatch(/o\.deleted_at is null/);
    expect(sql).toMatch(/\(li\.metadata -> 'payment_fee'\) is null/);
    expect(sql).toMatch(/li\.variant_id is not null/);
    expect(sql).toMatch(/- oi\.return_received_quantity/);
    // Delivered units only, unless the order itself is completed.
    expect(sql).toMatch(
      /when o\.status = 'completed' then oi\.quantity else oi\.delivered_quantity/,
    );
  });

  it("returns whole units per variant and leaves out zeros", async () => {
    const { container } = fakeContainer([
      { variant_id: "var_a", units: "12" },
      { variant_id: "var_b", units: 0 },
    ]);
    expect([...(await countUnitsSold(container, 90))]).toEqual([["var_a", 12]]);
  });

  it("reads once an hour, not per request", async () => {
    jest.useFakeTimers({ now: new Date("2026-12-19T06:00:00Z") });
    const { raw, container } = fakeContainer([{ variant_id: "var_a", units: 3 }]);
    await cachedUnitsSold(container, 90);
    await cachedUnitsSold(container, 90);
    expect(raw).toHaveBeenCalledTimes(1);
    jest.setSystemTime(Date.now() + UNITS_SOLD_TTL_MS + 1);
    await cachedUnitsSold(container, 90);
    expect(raw).toHaveBeenCalledTimes(2);
  });

  it("does not keep a failed read", async () => {
    const failing = fakeContainer(new Error("db down"));
    await expect(cachedUnitsSold(failing.container, 90)).rejects.toThrow("db down");
    const ok = fakeContainer([]);
    await cachedUnitsSold(ok.container, 90);
    expect(ok.raw).toHaveBeenCalledTimes(1);
  });
});
