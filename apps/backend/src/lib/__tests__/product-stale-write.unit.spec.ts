import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { EventEmitter } from "events";
import { PRODUCT_CHANGED_MESSAGE } from "../price-margin-text";
import { checkProductBrand, checkProductStaleWrite } from "../product-stale-write";

const NOW = new Date("2026-12-31T10:00:00.123Z");

/** A product table of one row, `prod_1`, answering the check's statements. */
function fakePg(row: { updated_at: Date } | null) {
  const calls: { sql: string; bindings: unknown[] }[] = [];
  const raw = async (sql: string, bindings: unknown[] = []) => {
    calls.push({ sql, bindings });
    const [id, value] = bindings as [string, string];
    if (sql.startsWith("update") && sql.includes("clock_timestamp")) {
      if (!row || id !== "prod_1" || new Date(value).getTime() !== row.updated_at.getTime()) {
        return { rows: [] };
      }
      row.updated_at = new Date(row.updated_at.getTime() + 1);
      return { rows: [{ ...row }] };
    }
    if (sql.startsWith("select")) return { rows: row && id === "prod_1" ? [{ ...row }] : [] };
    return { rows: [] };
  };
  return { raw, calls };
}

async function run(pg: ReturnType<typeof fakePg>, additional_data?: unknown, id = "prod_1") {
  const req = {
    params: { id },
    validatedBody: additional_data === undefined ? { title: "x" } : { additional_data },
    scope: { resolve: () => pg },
  };
  const res = Object.assign(new EventEmitter(), {
    statusCode: 200,
    sent: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.sent = body;
      return this;
    },
  });
  const passed: unknown[] = [];
  await checkProductStaleWrite(
    req as unknown as MedusaRequest,
    res as unknown as MedusaResponse,
    ((err?: unknown) => passed.push(err)) as never,
  );
  return { res, passed };
}

describe("checkProductStaleWrite (issue 2325)", () => {
  it("no precondition: passes on without touching the database", async () => {
    const pg = fakePg({ updated_at: NOW });
    for (const data of [undefined, null, {}, { brand_id: "b" }]) {
      const { passed, res } = await run(pg, data);
      expect([passed, res.sent]).toEqual([[undefined], undefined]);
    }
    expect(pg.calls).toHaveLength(0);
  });

  it("the value that was seen: claims and passes on; the same value again is a 409", async () => {
    const pg = fakePg({ updated_at: new Date(NOW) });
    const first = await run(pg, { expected_updated_at: NOW.toISOString() });
    expect([first.passed, first.res.sent]).toEqual([[undefined], undefined]);
    const second = await run(pg, { expected_updated_at: NOW.toISOString() });
    expect(second.passed).toEqual([]);
    expect([second.res.statusCode, second.res.sent]).toEqual([
      409,
      {
        type: "conflict",
        code: "product_changed",
        message: PRODUCT_CHANGED_MESSAGE,
        updated_at: "2026-12-31T10:00:00.124Z",
      },
    ]);
  });

  it("a failed write puts the claimed updated_at back; a good one keeps it", async () => {
    const pg = fakePg({ updated_at: new Date(NOW) });
    const ok = await run(pg, { expected_updated_at: NOW.toISOString() });
    ok.res.emit("finish");
    expect(pg.calls.filter((c) => c.sql.includes("CAST(? AS timestamptz) where id"))).toEqual([]);
    const later = new Date(NOW.getTime() + 1).toISOString();
    const failed = await run(pg, { expected_updated_at: later });
    failed.res.statusCode = 400;
    failed.res.emit("finish");
    const restore = pg.calls.at(-1)!;
    expect(restore.sql).toContain("where id = ? and updated_at = ?");
    expect(restore.bindings.slice(0, 2)).toEqual([later, "prod_1"]);
  });

  it("a connection closed before the answer gives the claim back once; after it, never (issue 2336)", async () => {
    const restores = (pg: ReturnType<typeof fakePg>) =>
      pg.calls.filter((c) => c.sql.includes("CAST(? AS timestamptz) where id")).length;
    const pg = fakePg({ updated_at: new Date(NOW) });
    const aborted = await run(pg, { expected_updated_at: NOW.toISOString() });
    aborted.res.emit("close");
    aborted.res.emit("close");
    expect(restores(pg)).toBe(1);

    const pg2 = fakePg({ updated_at: new Date(NOW) });
    const ok = await run(pg2, { expected_updated_at: NOW.toISOString() });
    Object.assign(ok.res, { writableFinished: true });
    ok.res.emit("finish");
    ok.res.emit("close");
    expect(restores(pg2)).toBe(0);

    const pg3 = fakePg({ updated_at: new Date(NOW) });
    const failed = await run(pg3, { expected_updated_at: NOW.toISOString() });
    failed.res.statusCode = 400;
    Object.assign(failed.res, { writableFinished: true });
    failed.res.emit("finish");
    failed.res.emit("close");
    expect(restores(pg3)).toBe(1);
  });

  it("an unknown product passes on, so Medusa answers 404", async () => {
    const { passed, res } = await run(fakePg(null), { expected_updated_at: NOW.toISOString() });
    expect([passed, res.sent]).toEqual([[undefined], undefined]);
  });
});

describe("checkProductBrand (issue 2336)", () => {
  const check = async (additional_data: unknown) => {
    const listBrands = jest.fn(async ({ id }: { id: string }) =>
      id === "brand_known" ? [{ id }] : [],
    );
    const req = { validatedBody: { additional_data }, scope: { resolve: () => ({ listBrands }) } };
    const passed: unknown[] = [];
    await checkProductBrand(
      req as unknown as MedusaRequest,
      {} as MedusaResponse,
      ((err?: unknown) => passed.push(err)) as never,
    );
    return { passed, asked: listBrands.mock.calls.length };
  };

  it("an unknown brand is a 400 before anything is written", async () => {
    const { passed } = await check({ brand_id: "brand_missing" });
    expect(passed).toHaveLength(1);
    expect(passed[0]).toMatchObject({ type: "invalid_data", message: "Unknown brand_id" });
  });

  it("a known brand, no brand, or removing it passes on", async () => {
    expect(await check({ brand_id: "brand_known" })).toEqual({ passed: [undefined], asked: 1 });
    for (const data of [undefined, null, {}, { brand_id: null }, { brand_id: "" }]) {
      expect(await check(data)).toEqual({ passed: [undefined], asked: 0 });
    }
  });
});
