import type { MedusaContainer } from "@medusajs/framework/types";
import { applyFlag, applyResolve, undoCheck } from "../product-check-store";

type Row = Record<string, unknown> & { id: string; product_id: string };

/** A container with an in-memory product-check service and one product. */
function fake(initial: Row[] = []) {
  const rows = [...initial];
  const svc = {
    listProductChecks: async (f: { product_id: string }) =>
      rows.filter((r) => r.product_id === f.product_id).map((r) => ({ ...r })), // copies, like a database read
    createProductChecks: async (d: Record<string, unknown>) => {
      const r = { id: `pchk_${rows.length + 1}`, ...d } as Row;
      rows.push(r);
      return r;
    },
    updateProductChecks: async (d: Row) => {
      const r = rows.find((x) => x.id === d.id)!;
      Object.assign(r, d);
      return r;
    },
    deleteProductChecks: async (ids: string[]) => {
      for (const id of ids)
        rows.splice(
          rows.findIndex((x) => x.id === id),
          1,
        );
    },
  };
  const query = { graph: async () => ({ data: [{ id: "prod_1", status: "published" }] }) };
  const container = {
    resolve: (key: string) => (key === "productCheck" ? svc : query),
  } as unknown as MedusaContainer;
  return { container, rows };
}

describe("product check compensation (fail-closed audit)", () => {
  it("undoing a new flag deletes the row", async () => {
    const { container, rows } = fake();
    const { undo } = await applyFlag(container, "prod_1", { reasons: ["no_price"] }, "user_1");
    expect(rows).toHaveLength(1);
    await undoCheck(container, undo);
    expect(rows).toEqual([]);
  });

  it("undoing a re-flag restores the previous row, even a checked one", async () => {
    const old = {
      id: "pchk_old",
      product_id: "prod_1",
      reasons: ["other"],
      note: "old",
      status: "checked",
      flagged_by: "user_0",
      flagged_at: new Date("2026-12-01T00:00:00Z"),
      checked_by: "user_9",
      checked_at: new Date("2026-12-02T00:00:00Z"),
    };
    const { container, rows } = fake([{ ...old }]);
    const { undo, after } = await applyFlag(
      container,
      "prod_1",
      { reasons: ["duplicate"], note: "new" },
      "user_1",
    );
    expect(after).toMatchObject({ status: "open", reasons: ["duplicate"], checked_at: null });
    await undoCheck(container, undo);
    expect(rows).toEqual([old]);
  });

  it("undoing a resolve reopens the check; resolving without an open check is a 404", async () => {
    const open = {
      id: "pchk_1",
      product_id: "prod_1",
      reasons: ["unit_unclear"],
      note: null,
      status: "open",
      flagged_by: "user_0",
      flagged_at: new Date("2026-12-01T00:00:00Z"),
      checked_by: null,
      checked_at: null,
    };
    const { container, rows } = fake([{ ...open }]);
    const { undo, after } = await applyResolve(container, "prod_1", "user_1");
    expect(after.status).toBe("checked");
    await undoCheck(container, undo);
    expect(rows).toEqual([open]);
    rows[0]!.status = "checked";
    await expect(applyResolve(container, "prod_1", "user_1")).rejects.toThrow("no open check");
  });
});
