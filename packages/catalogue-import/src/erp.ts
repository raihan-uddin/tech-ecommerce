// Read-only ERP access (MySQL). Every query runs alone inside a READ ONLY transaction.

/** One SELECT inside a READ ONLY transaction. `ERP_DB_*` env vars override the defaults. */
export async function readErp<T>(database: string, sql: string, params: unknown[]): Promise<T[]> {
  const mysql = await import("mysql2/promise");
  const db = await mysql.createConnection({
    host: process.env.ERP_DB_HOST ?? "127.0.0.1",
    port: Number(process.env.ERP_DB_PORT ?? 3306),
    user: process.env.ERP_DB_USER ?? "root",
    password: process.env.ERP_DB_PASSWORD ?? "",
    database: process.env.ERP_DB_NAME ?? database,
  });
  try {
    await db.query("START TRANSACTION READ ONLY");
    const [rows] = await db.query(sql, params);
    await db.query("ROLLBACK");
    return rows as T[];
  } finally {
    await db.end();
  }
}

/** The ERP cash price as the import stores it: rounded up to whole taka; 0 or empty = null. */
export const importedCash = (sellPrice: string | number | null): number | null =>
  Number(sellPrice ?? 0) > 0 ? Math.ceil(Number(sellPrice)) : null;

export type LivePrice = { cash: number | null; active: boolean };

/** Live ERP cash price (rounded the way the import rounds) and active status for these ERP ids. */
export async function liveErpPrices(
  database: string,
  ids: number[],
): Promise<Map<number, LivePrice>> {
  const rows = await readErp<{ id: number; sell_price: string | null; status: number | null }>(
    database,
    "SELECT id, sell_price, status FROM prod_models WHERE id IN (?)",
    [ids.length ? ids : [-1]],
  );
  return new Map(
    rows.map((r) => [r.id, { cash: importedCash(r.sell_price), active: Number(r.status) === 1 }]),
  );
}

/** Live ERP cash prices only (the import's spot check). */
export async function liveCashPrices(
  database: string,
  ids: number[],
): Promise<Map<number, number | null>> {
  const live = await liveErpPrices(database, ids);
  return new Map([...live].map(([id, l]) => [id, l.cash]));
}
