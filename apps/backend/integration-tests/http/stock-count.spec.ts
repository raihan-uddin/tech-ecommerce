import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore, type SeedStoreResult } from "../../src/lib/seed-store";
import { ambiguousLocationMessage } from "../../src/lib/stock-count";
import { STOCK_BUSY_MESSAGE } from "../../src/lib/stock-lock";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { COUNT_CHUNK, countPart } from "../../src/workflows/stock/apply-stock-count";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const SKUS = ["CAM-1", "CAM-2", "CAM-3", "SVC-1"];

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("stock count upload (#318)", () => {
      let seeded: SeedStoreResult;
      let location: string;
      let owner: Awaited<ReturnType<typeof staffUser>>;
      const items: Record<string, string> = {};

      const call = (path: string, body: object, staff = owner) =>
        api.post(`/admin/stock-count/${path}`, body, {
          headers: staff.headers,
          validateStatus: () => true,
        });
      const stock = async () => {
        const levels = await getContainer()
          .resolve(Modules.INVENTORY)
          .listInventoryLevels({ location_id: seeded.locationIds[0]! });
        return Object.fromEntries(
          Object.entries(items).map(([sku, id]) => [
            sku,
            Number(levels.find((l) => l.inventory_item_id === id)?.stocked_quantity ?? -1),
          ]),
        );
      };
      const audit = () =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "stock.count" }, { order: { created_at: "ASC" } });

      beforeEach(async () => {
        const container = getContainer();
        seeded = await seedStore(container, client!);
        await seedRoles(container);
        owner = await staffUser(container, "owner");
        const [loc] = await container
          .resolve(Modules.STOCK_LOCATION)
          .listStockLocations({ id: seeded.locationIds[0]! });
        location = loc!.name;
        // CAM-1..3 have tracked stock; SVC-1 (a service) has none.
        await createProductsWorkflow(container).run({
          input: {
            products: SKUS.map((sku) => ({
              title: `Product ${sku}`,
              status: ProductStatus.PUBLISHED,
              options: [{ title: "Default", values: ["Default"] }],
              sales_channels: [{ id: seeded.salesChannelId }],
              variants: [
                {
                  title: "Default",
                  sku,
                  options: { Default: "Default" },
                  manage_inventory: sku.startsWith("CAM"),
                  prices: [{ currency_code: "bdt", amount: 1000 }],
                },
              ],
            })),
          },
        });
        const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "product_variant",
          fields: ["sku", "inventory_items.inventory_item_id"],
          filters: { sku: SKUS },
        });
        for (const v of data as { sku: string; inventory_items: { inventory_item_id: string }[] }[])
          if (v.inventory_items[0]) items[v.sku] = v.inventory_items[0].inventory_item_id;
        // CAM-1 has 5 in the showroom, CAM-2 has 2; CAM-3 has no level yet.
        await container.resolve(Modules.INVENTORY).createInventoryLevels(
          [
            ["CAM-1", 5],
            ["CAM-2", 2],
          ].map(([sku, qty]) => ({
            inventory_item_id: items[sku as string]!,
            location_id: seeded.locationIds[0]!,
            stocked_quantity: qty as number,
          })),
        );
      });

      it("only roles with stock.edit: Owner, Manager and Warehouse / Stock", async () => {
        const container = getContainer();
        const csv = "sku,quantity\nCAM-1,5\n";
        for (const [role, status] of [
          ["manager", 200],
          ["warehouse_stock", 200],
          ["order_manager", 403],
          ["sales_showroom", 403],
          ["accounts", 403],
          ["content_seo", 403],
          ["support_readonly", 403],
        ] as const) {
          const staff = await staffUser(container, role);
          const preview = await call("preview", { csv }, staff);
          expect([role, preview.status]).toEqual([role, status]);
          const apply = await call(
            "apply",
            { csv, token: preview.data.token ?? "0".repeat(64) },
            staff,
          );
          expect([role, apply.status]).toEqual([role, status]);
          const template = await api.get("/admin/stock-count/template", {
            headers: staff.headers,
            validateStatus: () => true,
          });
          expect([role, template.status]).toEqual([role, status]);
        }
      });

      it("template: one row per tracked product, quantity empty (blind count)", async () => {
        const res = await api.get("/admin/stock-count/template", { headers: owner.headers });
        expect(res.data.csv).toBe(
          [
            "sku,location,quantity,name",
            `CAM-1,${location},,Product CAM-1`,
            `CAM-2,${location},,Product CAM-2`,
            `CAM-3,${location},,Product CAM-3`,
            "",
          ].join("\n"),
        );
      });

      it("preview: the diff and the rejected rows with reasons; nothing changes", async () => {
        const csv = [
          "SKU,Location,Counted qty,Name",
          `CAM-1,${location},8,ignored`, // 5 → 8
          "CAM-2,,2,", // same as now: unchanged (location may be blank with one location)
          "CAM-3,,,", // blank quantity: not counted
          "NOPE-9,,4,",
          "CAM-3,Elsewhere,1,",
          "SVC-1,,3,",
          "CAM-3,,-1,",
        ].join("\r\n");
        const res = await call("preview", { csv: `\uFEFF${csv}` });
        expect(res.status).toBe(200);
        expect(res.data).toMatchObject({
          locations: [location],
          not_sold: [],
          unchanged: 1,
          correct: [{ sku: "CAM-2", location, location_id: seeded.locationIds[0] }],
          changes: [{ line: 2, sku: "CAM-1", title: "Product CAM-1", location, from: 5, to: 8 }],
          issues: [
            { line: 5, sku: "NOPE-9", problem: "unknown_sku", value: "4" },
            { line: 6, sku: "CAM-3", problem: "wrong_location", value: "Elsewhere" },
            { line: 7, sku: "SVC-1", problem: "stock_not_tracked", value: "3" },
            { line: 8, sku: "CAM-3", problem: "negative", value: "-1" },
          ],
        });
        expect(await stock()).toEqual({ "CAM-1": 5, "CAM-2": 2, "CAM-3": -1 });
        expect(await audit()).toHaveLength(0);

        for (const bad of ["", "name,qty\nx,1\n"]) {
          expect((await call("preview", { csv: bad })).status).toBe(400);
        }
      });

      it("apply: valid rows set through the inventory module, audited per level with the batch id; idempotent", async () => {
        const csv = `sku,location,quantity\nCAM-1,${location},0\nCAM-2,,7\nCAM-3,,4\nCAM-2x,,1\nCAM-1b,,2.5\n`;
        const preview = await call("preview", { csv });
        expect(preview.data.changes).toHaveLength(3);

        const res = await call("apply", { csv, token: preview.data.token });
        expect(res.status).toBe(200);
        expect(res.data).toMatchObject({ updated: 3, unchanged: 0 });
        expect(res.data.batch_id).toMatch(/^count_/);
        expect(res.data.issues.map((i: { problem: string }) => i.problem)).toEqual([
          "unknown_sku",
          "unknown_sku",
        ]);
        expect(await stock()).toEqual({ "CAM-1": 0, "CAM-2": 7, "CAM-3": 4 });

        const entries = await audit();
        expect(entries).toHaveLength(3);
        for (const e of entries) {
          expect(e).toMatchObject({
            actor_user_id: owner.user.id,
            actor_role: "owner",
            entity_type: "stock_count",
            entity_id: res.data.batch_id,
          });
        }
        expect(
          entries.map((e) => [
            (e.after as { sku: string }).sku,
            (e.before as { stocked_quantity: number }).stocked_quantity,
            (e.after as { stocked_quantity: number }).stocked_quantity,
          ]),
        ).toEqual(
          expect.arrayContaining([
            ["CAM-1", 5, 0],
            ["CAM-2", 2, 7],
            ["CAM-3", 0, 4],
          ]),
        );

        // The storefront shows the new states (never the count).
        const list = await api.get("/store/products?fields=+variants.sku", {
          headers: { "x-publishable-api-key": seeded.publishableKey },
        });
        const states = Object.fromEntries(
          list.data.products.map((p: { variants: { sku: string }[]; stock_state: string }) => [
            p.variants[0]!.sku,
            p.stock_state,
          ]),
        );
        expect(states).toMatchObject({ "CAM-1": "out", "CAM-2": "in", "CAM-3": "in" });

        // The same sheet again: the old token no longer matches, and a new preview has no changes.
        expect((await call("apply", { csv, token: preview.data.token })).status).toBe(409);
        const again = await call("preview", { csv });
        expect(again.data).toMatchObject({ changes: [], unchanged: 3 });
        expect(again.data.correct.map((r: { sku: string }) => r.sku)).toEqual([
          "CAM-1",
          "CAM-2",
          "CAM-3",
        ]);
        const second = await call("apply", { csv, token: again.data.token });
        expect(second.data).toMatchObject({ batch_id: null, updated: 0, unchanged: 3 });
        expect(await audit()).toHaveLength(3);
        expect(await stock()).toEqual({ "CAM-1": 0, "CAM-2": 7, "CAM-3": 4 });
      });

      it("the same sheet applied twice at once (issue 2096): written once, one audit entry per level", async () => {
        const csv = "sku,quantity\nCAM-1,9\nCAM-2,7\n";
        const { token } = (await call("preview", { csv })).data;
        const both = await Promise.all([1, 2].map(() => call("apply", { csv, token })));
        expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
        expect(await stock()).toMatchObject({ "CAM-1": 9, "CAM-2": 7 });
        expect(await audit()).toHaveLength(2);
      });

      it("preview: names the locations the shop does not sell from (issue 1674)", async () => {
        const store = await getContainer()
          .resolve(Modules.STOCK_LOCATION)
          .createStockLocations({ name: "Store room" });
        const res = await call("preview", {
          csv: `sku,location,quantity\nCAM-1,${location},8\nCAM-1,Store room,3\n`,
        });
        expect(res.data.not_sold).toEqual([store.id]);
        expect(res.data.changes.map((c: { location: string }) => c.location)).toEqual([
          location,
          "Store room",
        ]);
      });

      it("at most 1,000,000 of a product: the row is named and left out (issue 1813)", async () => {
        const res = await call("preview", { csv: "sku,quantity\nCAM-1,1000000\nCAM-2,1000001\n" });
        expect(res.data.changes).toMatchObject([{ sku: "CAM-1", to: 1_000_000 }]);
        expect(res.data.issues).toEqual([
          { line: 3, sku: "CAM-2", problem: "too_large", value: "1000001" },
        ]);
      });

      it("two locations with one name: the file is refused by name and works by ID (issue 1813)", async () => {
        const own = seeded.locationIds[0]!;
        const twin = await getContainer()
          .resolve(Modules.STOCK_LOCATION)
          .createStockLocations({ name: location.toUpperCase() });
        const file = (at: string) => `sku,location,quantity\nCAM-2,${own},3\nCAM-1,${at},8\n`;
        for (const [path, more] of [
          ["preview", {}],
          ["apply", { token: "0".repeat(64) }],
        ] as const) {
          const refused = await call(path, { csv: file(location), ...more });
          expect([refused.status, refused.data.message]).toEqual([
            400,
            ambiguousLocationMessage(3, location),
          ]);
        }

        // The template writes what the upload needs.
        const template = await api.get("/admin/stock-count/template", { headers: owner.headers });
        expect(template.data.csv).toContain(`\nCAM-1,${own},,`);
        expect(template.data.csv).toContain(`\nCAM-1,${twin.id},,`);

        const csv = file(twin.id);
        const { data } = await call("preview", { csv });
        expect(data.not_sold).toEqual([twin.id]);
        expect(data.changes).toMatchObject([
          { sku: "CAM-2", location: `${location} (${own})`, location_id: own, from: 2, to: 3 },
          { sku: "CAM-1", location_id: twin.id, from: 0, to: 8 },
        ]);
        expect((await call("apply", { csv, token: data.token })).data.updated).toBe(2);
        expect(await stock()).toEqual({ "CAM-1": 5, "CAM-2": 3, "CAM-3": -1 });
        const levels = await getContainer()
          .resolve(Modules.INVENTORY)
          .listInventoryLevels({ location_id: twin.id });
        expect(levels.map((l) => [l.inventory_item_id, Number(l.stocked_quantity)])).toEqual([
          [items["CAM-1"], 8],
        ]);
      });

      it("a location named like another one's ID is written by its own ID (issue 1813)", async () => {
        const own = seeded.locationIds[0]!;
        const odd = await getContainer()
          .resolve(Modules.STOCK_LOCATION)
          .createStockLocations({ name: own });
        const template = await api.get("/admin/stock-count/template", { headers: owner.headers });
        expect(template.data.csv).toContain(`\nCAM-1,${location},,`);
        expect(template.data.csv).toContain(`\nCAM-1,${odd.id},,`);
        expect(template.data.csv).not.toContain(`\nCAM-1,${own},,`);
        const { data } = await call("preview", {
          csv: `sku,location,quantity\nCAM-1,${odd.id},8\nCAM-1,${own},9\n`,
        });
        expect(
          data.changes.map((c: { location: string; location_id: string }) => [
            c.location_id,
            c.location,
          ]),
        ).toEqual([
          [odd.id, `${own} (${odd.id})`],
          [own, location],
        ]);
      });

      it("apply: stock that moved after the preview stops the apply (409), nothing is written", async () => {
        const csv = "sku,quantity\nCAM-1,9\n";
        const preview = await call("preview", { csv });
        await getContainer()
          .resolve(Modules.INVENTORY)
          .updateInventoryLevels([
            {
              inventory_item_id: items["CAM-1"]!,
              location_id: seeded.locationIds[0]!,
              stocked_quantity: 4,
            },
          ]);
        const res = await call("apply", { csv, token: preview.data.token });
        expect(res.status).toBe(409);
        expect((await stock())["CAM-1"]).toBe(4);
        expect(await audit()).toHaveLength(0);
      });

      describe("a big count is applied in parts (issue 1726)", () => {
        const START = 5;
        // Four full parts of `size` and a small one: N products. Set by `products`.
        let size: number;
        let tail: number;
        let N: number;
        let skus: string[] = [];
        let csv: string;
        let once: (string | number)[][];
        /** The big products in the order the parts are made: by inventory item id. */
        let ordered: string[];

        const locking = () => getContainer().resolve(Modules.LOCKING);
        const log = () => getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const big = async () => {
          const now = await stock();
          return ordered.map((sku) => now[sku]);
        };
        /** [sku, from, to] of every audited change of this batch, sorted by SKU. */
        const trail = async () =>
          (await log().listAuditEntries({ action: "stock.count" }, { take: null }))
            .map((e) => {
              const after = e.after as { sku: string; stocked_quantity: number };
              const before = e.before as { stocked_quantity: number };
              return [after.sku, before.stocked_quantity, after.stocked_quantity];
            })
            .sort((a, b) => (a[0]! < b[0]! ? -1 : 1));
        const preview = async () => (await call("preview", { csv })).data;
        const apply = async (token: string) => call("apply", { csv, token });

        /** Creates the products of one test and sets the part size it runs with. */
        async function products(partSize: number, rest: number) {
          [size, tail, N] = [partSize, rest, 4 * partSize + rest];
          countPart.size = size;
          skus = Array.from({ length: N }, (_, i) => `BIG-${String(i).padStart(4, "0")}`);
          csv = `sku,quantity\n${skus.map((sku) => `${sku},9`).join("\n")}\n`;
          once = skus.map((sku) => [sku, START, 9]);
          const container = getContainer();
          await createProductsWorkflow(container).run({
            input: {
              products: skus.map((sku) => ({
                title: `Product ${sku}`,
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Default", values: ["Default"] }],
                sales_channels: [{ id: seeded.salesChannelId }],
                variants: [
                  {
                    title: "Default",
                    sku,
                    options: { Default: "Default" },
                    manage_inventory: true,
                    prices: [{ currency_code: "bdt", amount: 1000 }],
                  },
                ],
              })),
            },
          });
          const inventory = container.resolve(Modules.INVENTORY);
          const found = await inventory.listInventoryItems({ sku: skus }, { take: null });
          for (const i of found) items[i.sku!] = i.id;
          ordered = [...skus].sort((a, b) => (items[a]! < items[b]! ? -1 : 1));
          await inventory.createInventoryLevels(
            skus.map((sku) => ({
              inventory_item_id: items[sku]!,
              location_id: seeded.locationIds[0]!,
              stocked_quantity: START,
            })),
          );
        }
        afterEach(() => {
          jest.restoreAllMocks();
          countPart.size = COUNT_CHUNK;
          for (const sku of skus) delete items[sku];
        });

        it("each part has its own lock: products of a finished part are free at once", async () => {
          // The real size: 205 products, more than one page of every list on the way.
          await products(COUNT_CHUNK, 5);
          const write = log().createAuditEntries.bind(log()) as (rows: unknown) => Promise<never>;
          const sizes: number[] = [];
          let free = false;
          jest.spyOn(log(), "createAuditEntries").mockImplementation((async (rows: unknown[]) => {
            sizes.push(rows.length);
            // What a checkout of a first-part product does while the second part is written.
            if (sizes.length === 2) {
              await locking().execute(items[ordered[0]!]!, async () => void (free = true), {
                timeout: 1,
              });
            }
            return write(rows);
          }) as never);
          const res = await apply((await preview()).token);
          expect(res.status).toBe(200);
          expect(res.data).toMatchObject({ updated: N, unchanged: 0, issues: [], not_applied: [] });
          expect(sizes).toEqual([50, 50, 50, 50, 5]);
          expect(free).toBe(true);
          expect(await big()).toEqual(ordered.map(() => 9));
          expect(await trail()).toEqual(once);
        });

        it("a failure half way: written parts stay, the rest is listed; the sheet can be applied again", async () => {
          // Parts of 16, more than one page of 15: the undo must reach every row of the part.
          await products(16, 1);
          const write = log().createAuditEntries.bind(log()) as (rows: unknown) => Promise<never>;
          let calls = 0;
          const spy = jest.spyOn(log(), "createAuditEntries").mockImplementation((async (
            rows: unknown[],
          ) => {
            if (++calls === 2) throw new Error("db down");
            return write(rows);
          }) as never);
          const res = await apply((await preview()).token);
          expect(res.status).toBe(200);
          expect(res.data).toMatchObject({ updated: size });
          const left = res.data.not_applied as { sku: string; line: number; problem: string }[];
          expect(left.map((r) => r.sku)).toEqual(ordered.slice(size).sort());
          expect(left[0]).toMatchObject({
            line: skus.indexOf(left[0]!.sku) + 2,
            location,
            problem: "write_failed",
          });
          expect(calls).toBe(2); // it stopped: the third part was not tried
          spy.mockRestore();
          // The part that failed was undone; stock and activity log agree row by row.
          const written = new Set(ordered.slice(0, size));
          expect(await big()).toEqual(ordered.map((sku) => (written.has(sku) ? 9 : START)));
          expect(await trail()).toEqual(once.filter(([sku]) => written.has(sku as string)));

          // The same sheet again writes only what is missing: every row is audited once in all.
          const again = await preview();
          expect(again.unchanged).toBe(size);
          expect(again.changes).toHaveLength(N - size);
          const second = await apply(again.token);
          expect(second.data).toMatchObject({ updated: N - size, not_applied: [] });
          expect(await big()).toEqual(ordered.map(() => 9));
          expect(await trail()).toEqual(once);
        });

        it("a busy part and a row that moved are left out and named; the others are applied", async () => {
          await products(2, 1);
          const { token } = await preview();
          const busy = ordered[0]!;
          const moved = ordered[size]!;
          await locking().acquire(items[busy]!, { ownerId: "test", expire: 60 });
          // While the count waits for the busy product, a delivery changes one of the second part.
          const applying = apply(token);
          await new Promise((r) => setTimeout(r, 1500));
          await getContainer()
            .resolve(Modules.INVENTORY)
            .updateInventoryLevels([
              {
                inventory_item_id: items[moved]!,
                location_id: seeded.locationIds[0]!,
                stocked_quantity: 7,
              },
            ]);
          const res = await applying;
          await locking().release(items[busy]!, { ownerId: "test" });
          expect(res.status).toBe(200);
          expect(res.data.updated).toBe(N - size - 1);
          const reasons = new Map(
            (res.data.not_applied as { sku: string; problem: string }[]).map((r) => [
              r.sku,
              r.problem,
            ]),
          );
          expect(reasons.size).toBe(size + 1);
          expect(reasons.get(moved)).toBe("stock_changed");
          for (const sku of ordered.slice(0, size)) {
            expect(reasons.get(sku)).toBe("stock_busy");
          }
          const now = await stock();
          expect([now[busy], now[moved], now[ordered[size + 1]!]]).toEqual([START, 7, 9]);
          expect(await trail()).toHaveLength(N - size - 1);
        });

        it("a part saved before its lock was lost: the levels are read again and the truth is told", async () => {
          await products(2, 1);
          const real = locking().execute.bind(locking()) as (...a: unknown[]) => Promise<unknown>;
          const second = items[ordered[size]!]!;
          // What the Redis lock does when its lease is gone: it fails after the job has finished.
          const lose = () =>
            jest.spyOn(locking(), "execute").mockImplementation((async (
              key: string,
              ...rest: unknown[]
            ) => {
              const out = await real(key, ...rest);
              if (key === second) throw new Error("Lost the lock");
              return out;
            }) as never);
          lose();
          const res = await apply((await preview()).token);
          expect(res.status).toBe(200);
          // The first two parts are saved, the others were not tried.
          expect(res.data.updated).toBe(2 * size);
          const left = res.data.not_applied as { sku: string; problem: string }[];
          expect(left.map((r) => r.sku)).toEqual(ordered.slice(2 * size).sort());
          expect(new Set(left.map((r) => r.problem))).toEqual(new Set(["write_failed"]));
          expect(await trail()).toHaveLength(2 * size);
          jest.restoreAllMocks();

          // The levels cannot be read again either: nobody can say, and nothing is claimed.
          const rest = `sku,quantity\n${ordered.map((sku) => `${sku},12`).join("\n")}\n`;
          const seen = await call("preview", { csv: rest });
          lose();
          const inventory = getContainer().resolve(Modules.INVENTORY);
          const read = inventory.listInventoryLevels.bind(inventory) as (
            ...a: unknown[]
          ) => Promise<never>;
          let reads = 0;
          jest.spyOn(inventory, "listInventoryLevels").mockImplementation((async (
            filter: { inventory_item_id?: unknown },
            ...more: unknown[]
          ) => {
            // One read inside the lock per part, then the one after the failure.
            if (
              Array.isArray(filter?.inventory_item_id) &&
              more.length &&
              filter.inventory_item_id.includes(second)
            ) {
              if (++reads === 2) throw new Error("db down");
            }
            return read(filter, ...more);
          }) as never);
          const unsure = await call("apply", { csv: rest, token: seen.data.token });
          expect(unsure.status).toBe(200);
          expect(unsure.data.updated).toBe(size);
          const maybe = (unsure.data.not_applied as { sku: string; problem: string }[]).filter(
            (r) => r.problem === "maybe_applied",
          );
          expect(maybe.map((r) => r.sku).sort()).toEqual(ordered.slice(size, 2 * size).sort());
        });

        // The free part (`free`) is the one written; the busy ones need not follow each other.
        it.each([[0, [1, 2, 3]] as const, [2, [0, 1, 3]] as const])(
          "three busy parts in all: the count stops and returns the rest (part %i free)",
          async (free, busy) => {
            await products(2, 1);
            const { token } = await preview();
            const held = busy.map((part) => items[ordered[part * size]!]!);
            for (const key of held) await locking().acquire(key, { ownerId: "test", expire: 60 });
            const res = await apply(token);
            for (const key of held) await locking().release(key, { ownerId: "test" });
            expect(res.status).toBe(200);
            expect(res.data.updated).toBe(size);
            const problems = new Map(
              (res.data.not_applied as { sku: string; problem: string }[]).map((r) => [
                r.sku,
                r.problem,
              ]),
            );
            const written = ordered.slice(free * size, (free + 1) * size);
            expect(written.some((sku) => problems.has(sku))).toBe(false);
            const rest = ordered.filter((sku) => !written.includes(sku));
            expect(rest.map((sku) => problems.get(sku))).toEqual([
              ...Array(3 * size).fill("stock_busy"),
              ...Array(tail).fill("write_failed"), // free, but not tried
            ]);
            expect(await trail()).toHaveLength(size);
          },
        );

        it("nothing written at all is an error, not an empty success", async () => {
          await products(2, 1);
          const { token } = await preview();
          const spy = jest
            .spyOn(log(), "createAuditEntries")
            .mockRejectedValue(new Error("db down"));
          expect((await apply(token)).status).toBe(500);
          spy.mockRestore();
          expect(await big()).toEqual(ordered.map(() => START));
          expect(await trail()).toEqual([]);

          // A one-part sheet whose only product is busy: 409, try again.
          const one = `sku,quantity\n${ordered[0]},8\n`;
          const seen = await call("preview", { csv: one });
          await locking().acquire(items[ordered[0]!]!, { ownerId: "test", expire: 60 });
          const refused = await call("apply", { csv: one, token: seen.data.token });
          expect([refused.status, refused.data.message]).toEqual([409, STOCK_BUSY_MESSAGE]);
          await locking().release(items[ordered[0]!]!, { ownerId: "test" });
        });
      });
    });
  },
});
