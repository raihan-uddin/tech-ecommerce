// ONE-TIME catalogue import from the client's ERP (no live sync).
// Seeds the store with products, prices and an opening stock count. After import,
// prices and stock are managed in the store admin; the ERP is not read at runtime.
//
// Usage: node scripts/import-erp-snapshot.mjs            (reads .env.local DB_* settings)
import fs from "node:fs";
import mysql from "mysql2/promise";

const env = Object.fromEntries(
  fs.readFileSync(new URL("../.env.local", import.meta.url), "utf8")
    .split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)])
);
const db = await mysql.createConnection({
  host: env.DB_HOST ?? "127.0.0.1", user: env.DB_USER ?? "root", password: env.DB_PASSWORD ?? "", database: env.DB_NAME ?? "arvex",
});
const CATALOG_DB = env.CATALOG_DB ?? "tmebd_prod";
const [rows] = await db.query(
  `SELECT a.id, TRIM(a.model_name) AS model_name, a.sell_price, t.id AS catalog_id,
          inv.stock AS opening_stock, sales.sold_120d
     FROM prod_models a
     LEFT JOIN ${CATALOG_DB}.prod_models t ON TRIM(UPPER(t.model_name)) = TRIM(UPPER(a.model_name))
     LEFT JOIN (SELECT model_id, SUM(stock_in - stock_out) AS stock FROM inventory WHERE IFNULL(is_deleted,0)=0 GROUP BY model_id) inv ON inv.model_id = a.id
     LEFT JOIN (SELECT d.model_id, SUM(d.qty) AS sold_120d FROM sell_order_details d JOIN sell_order s ON s.id = d.sell_order_id
                 WHERE IFNULL(d.is_deleted,0)=0 AND s.date >= CURDATE() - INTERVAL 120 DAY GROUP BY d.model_id) sales ON sales.model_id = a.id
    WHERE a.item_id <> 1 AND a.status = 1`
);
await db.end();
const out = rows.map((r) => ({
  erpId: r.id,
  erpName: r.model_name,
  catalogId: r.catalog_id,
  price: Number(r.sell_price ?? 0),
  stock: Math.max(0, Math.round(Number(r.opening_stock ?? 0))), // opening stock only; edited in admin afterwards
  soldRecently: Math.round(Number(r.sold_120d ?? 0)),
}));
const file = new URL("../src/data/store-products.json", import.meta.url);
fs.writeFileSync(file, JSON.stringify({ importedAt: new Date().toISOString(), source: "arvex ERP (one-time import)", products: out }, null, 1));
console.log(`Imported ${out.length} products → src/data/store-products.json`);
