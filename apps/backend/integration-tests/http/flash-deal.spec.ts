import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow, deleteProductsWorkflow } from "@medusajs/medusa/core-flows";
import { clearClaimedCache } from "../../src/lib/flash-deal";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { syncFlashDealSoldOutWorkflow } from "../../src/workflows/pricing/sync-flash-deal-sold-out";
import { PRICES_BUSY_MESSAGE } from "../../src/lib/variant-price-lock";
import { placeOrder } from "../helpers/checkout";
import { loadAllClients } from "../helpers/clients";
import { holdPriceLock } from "../helpers/price-lock";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const HOUR = 3_600_000;
const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    // Flash deals (issue 1073): a sale price list marked in its metadata; claimed units come
    // from real orders placed since the list's start.
    describe("flash deals", () => {
      let store: { "x-publishable-api-key": string };
      let regionId: string;
      let manager: Awaited<ReturnType<typeof staffUser>>;
      let camera: { id: string; variantId: string };
      let recorder: { id: string; variantId: string };

      beforeEach(async () => {
        const container = getContainer();
        clearClaimedCache();
        await seedRoles(container);
        const seeded = await seedStore(container, client!);
        store = { "x-publishable-api-key": seeded.publishableKey };
        regionId = seeded.regionId;
        manager = await staffUser(container, "manager"); // prices.edit
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              ["Deal camera", 5000],
              ["Deal recorder", 9000],
            ].map(([title, amount]) => ({
              title: title as string,
              status: ProductStatus.PUBLISHED,
              options: [{ title: "Default", values: ["Default"] }],
              sales_channels: [{ id: seeded.salesChannelId }],
              variants: [
                {
                  title: "Default",
                  options: { Default: "Default" },
                  manage_inventory: false,
                  prices: [{ currency_code: "bdt", amount: amount as number }],
                },
              ],
            })),
          },
        });
        const byTitle = (t: string) => {
          const p = result.find((r) => r.title === t)!;
          return { id: p.id, variantId: p.variants[0]!.id };
        };
        camera = byTitle("Deal camera");
        recorder = byTitle("Deal recorder");
      });

      const createList = async (over: Record<string, unknown> = {}) => {
        const res = await api.post(
          "/admin/price-lists",
          {
            title: "Flash sale",
            description: "Test flash sale",
            type: "sale",
            status: "active",
            starts_at: iso(-HOUR),
            ends_at: iso(HOUR),
            prices: [
              { variant_id: camera.variantId, currency_code: "bdt", amount: 4000 },
              { variant_id: recorder.variantId, currency_code: "bdt", amount: 8000 },
            ],
            ...over,
          },
          { headers: manager.headers, ...ok },
        );
        expect(res.status).toBe(200);
        return res.data.price_list.id as string;
      };
      const mark = (id: string, body: object, headers: object = manager.headers) =>
        api.post(`/admin/price-lists/${id}/flash-deal`, body, { headers, ...ok });
      const storeDeal = async () =>
        (await api.get("/store/flash-deals", { headers: store })).data.flash_deal;

      it("a sale list is not a flash deal until staff mark it; marking is audited", async () => {
        const id = await createList();
        expect(await storeDeal()).toBeNull();

        const res = await mark(id, { flash_deal: true, quantities: { [camera.id]: 10 } });
        expect(res.status).toBe(200);
        expect(res.data.flash_deal).toMatchObject({ enabled: true, showing: true });
        expect(res.data.flash_deal.products).toEqual([
          {
            id: camera.id,
            title: "Deal camera",
            quantity: 10,
            claimed: 0,
            sold_out: false,
            cap_blocked: false,
          },
          {
            id: recorder.id,
            title: "Deal recorder",
            quantity: null,
            claimed: null,
            sold_out: false,
            cap_blocked: false,
          },
        ]);

        const deal = await storeDeal();
        expect(deal.id).toBe(id);
        expect(new Date(deal.ends_at).getTime()).toBeGreaterThan(Date.now());
        expect(deal.products).toEqual(
          [
            { id: camera.id, quantity: 10, claimed: 0, sold_out: false },
            { id: recorder.id, quantity: null, claimed: null, sold_out: false },
          ].sort((a, b) => a.id.localeCompare(b.id)),
        );

        // One entry, written by the workflow: the core-write middleware skips this route.
        const entries = await getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ entity_id: id });
        expect(entries.map((e) => e.action)).toEqual(["price_list.flash_deal.update"]);
        const [entry] = entries;
        expect(entry).toMatchObject({
          actor_user_id: manager.user.id,
          entity_type: "price_list",
          before: { flash_deal: false, quantities: {} },
          after: { flash_deal: true, quantities: { [camera.id]: 10 } },
        });
      });

      it("marking waits for another save of the same price list; too long is refused", async () => {
        const id = await createList();
        let lock = await holdPriceLock(getContainer(), id);
        const marking = mark(id, { flash_deal: true });
        await new Promise((r) => setTimeout(r, 500));
        expect(await storeDeal()).toBeNull();
        await lock.release();
        expect((await marking).status).toBe(200);
        expect((await storeDeal()).id).toBe(id);

        lock = await holdPriceLock(getContainer(), id);
        const busy = await mark(id, { flash_deal: false });
        expect([busy.status, busy.data.message]).toEqual([409, PRICES_BUSY_MESSAGE]);
        await lock.release();
        expect((await storeDeal()).id).toBe(id);
      });

      it("the deal price is the price the Store API and the cart charge", async () => {
        const id = await createList();
        await mark(id, { flash_deal: true });
        const { data } = await api.get(
          `/store/products?id[]=${camera.id}&region_id=${regionId}&fields=id,*variants.calculated_price`,
          { headers: store },
        );
        const price = data.products[0].variants[0].calculated_price;
        expect(price.calculated_amount).toBe(4000);
        expect(price.original_amount).toBe(5000);
        // What the storefront checks before it shows a product in the deal.
        expect(price.calculated_price.price_list_id).toBe(id);
      });

      it("claimed = units ordered since the start; earlier and cancelled orders do not count", async () => {
        const container = getContainer();
        const order = (quantity: number) =>
          placeOrder(api, container, {
            option: DELIVERY_DHAKA,
            provider: COD_PROVIDER,
            variantId: camera.variantId,
            quantity,
          });
        await order(5); // before the deal starts
        await new Promise((r) => setTimeout(r, 1100));
        const id = await createList({ starts_at: iso(-1000) });
        await mark(id, { flash_deal: true, quantities: { [camera.id]: 20, [recorder.id]: 20 } });
        const claimed = async ({ cached = false } = {}) => {
          // The Store route reuses a count for 30 s; a fresh one is asked for unless `cached`.
          if (!cached) clearClaimedCache();
          return Object.fromEntries(
            ((await storeDeal()).products as { id: string; claimed: number }[]).map((p) => [
              p.id,
              p.claimed,
            ]),
          );
        };
        expect(await claimed()).toEqual({ [camera.id]: 0, [recorder.id]: 0 });

        const first = await order(3);
        // Within the 30 s the public route does not count again; the admin widget always does.
        expect(await claimed({ cached: true })).toEqual({ [camera.id]: 0, [recorder.id]: 0 });
        const widget = await api.get(`/admin/price-lists/${id}/flash-deal`, {
          headers: manager.headers,
        });
        expect(
          widget.data.flash_deal.products.find((p: { id: string }) => p.id === camera.id).claimed,
        ).toBe(3);
        expect(await claimed()).toEqual({ [camera.id]: 3, [recorder.id]: 0 });

        const second = await order(2);
        expect(await claimed()).toEqual({ [camera.id]: 5, [recorder.id]: 0 });

        await container.resolve(Modules.ORDER).cancel(second.order.id);
        expect(await claimed()).toEqual({ [camera.id]: 3, [recorder.id]: 0 });
        expect(first.order.id).toBeTruthy();

        // Removing a quantity removes the count with it.
        const res = await mark(id, { quantities: { [camera.id]: null } });
        expect(res.status).toBe(200);
        const products = (await storeDeal()).products as { id: string }[];
        expect(products.find((p) => p.id === camera.id)).toEqual({
          id: camera.id,
          quantity: null,
          claimed: null,
          sold_out: false,
        });
      });

      it("ends at ends_at, and the deal that ends first is the one shown", async () => {
        const long = await createList({ title: "Long", ends_at: iso(5 * HOUR) });
        const short = await createList({
          title: "Short",
          ends_at: iso(HOUR),
          prices: [{ variant_id: camera.variantId, currency_code: "bdt", amount: 3500 }],
        });
        await mark(long, { flash_deal: true });
        await mark(short, { flash_deal: true });
        expect((await storeDeal()).id).toBe(short);

        // Staff end the short one in Medusa's own price list form: the long one takes over.
        const ended = await api.post(
          `/admin/price-lists/${short}`,
          { starts_at: iso(-2 * HOUR), ends_at: iso(-1000) },
          { headers: manager.headers, ...ok },
        );
        expect(ended.status).toBe(200);
        expect((await storeDeal()).id).toBe(long);

        // Core edits keep our metadata keys.
        const view = await api.get(`/admin/price-lists/${short}/flash-deal`, {
          headers: manager.headers,
        });
        expect(view.data.flash_deal).toMatchObject({ enabled: true, showing: false });

        expect((await mark(long, { flash_deal: false })).data.flash_deal.enabled).toBe(false);
        expect(await storeDeal()).toBeNull();
      });

      it("refuses a list without dates, an override list, unknown products and bad quantities", async () => {
        const noDates = await createList({ starts_at: null, ends_at: null });
        const res = await mark(noDates, { flash_deal: true });
        expect(res.status).toBe(400);
        expect(res.data.message).toMatch(/start and an end date/);
        // Quantities can be prepared before the dates are set.
        expect((await mark(noDates, { quantities: { [camera.id]: 5 } })).status).toBe(200);
        expect(await storeDeal()).toBeNull();

        const override = await createList({ type: "override" });
        expect((await mark(override, { flash_deal: true })).status).toBe(400);

        const id = await createList();
        expect((await mark(id, { quantities: { prod_unknown: 5 } })).status).toBe(400);
        for (const bad of [0, -1, 1.5, "10", 1_000_001]) {
          expect((await mark(id, { quantities: { [camera.id]: bad } })).status).toBe(400);
        }
        expect((await mark(id, { flash_deal: true, extra: 1 })).status).toBe(400);
        expect((await mark("plist_missing", { flash_deal: true })).status).toBe(404);
      });

      describe("the deal quantity is a cap", () => {
        const order = (quantity: number) =>
          placeOrder(api, getContainer(), {
            option: DELIVERY_DHAKA,
            provider: COD_PROVIDER,
            variantId: camera.variantId,
            quantity,
          });
        const cameraPrice = async () => {
          const { data } = await api.get(
            `/store/products?id[]=${camera.id}&region_id=${regionId}&fields=id,*variants.calculated_price`,
            { headers: store },
          );
          const price = data.products[0].variants[0].calculated_price;
          return {
            amount: price.calculated_amount,
            list: price.calculated_price.price_list_id ?? null,
          };
        };
        /** The check runs in a subscriber after the order event: wait for its result. */
        const until = async (amount: number) => {
          for (let i = 0; i < 100; i++) {
            if ((await cameraPrice()).amount === amount) return;
            await new Promise((r) => setTimeout(r, 100));
          }
          throw new Error(`the camera's price did not become ${amount}`);
        };
        const audit = (id: string, action: string) =>
          getContainer()
            .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
            .listAuditEntries({ entity_id: id, action });
        /** The entry is the last step of the check, written after the price changed: wait for it. */
        const logged = async (id: string, action: string) => {
          for (let i = 0; i < 100 && !(await audit(id, action)).length; i++) {
            await new Promise((r) => setTimeout(r, 100));
          }
          return audit(id, action);
        };
        const sync = (id: string) =>
          syncFlashDealSoldOutWorkflow(getContainer()).run({
            input: { price_list_id: id, actor: { user_id: null, role: null } },
          });
        const row = async (id: string) => {
          clearClaimedCache();
          const deal = await storeDeal();
          return (deal.products as { id: string }[]).find((p) => p.id === id);
        };

        it("a second live deal, not the one shown, is capped too (issue 2390)", async () => {
          // The shown deal ends first and holds only the recorder; the camera's deal ends later.
          const shown = await createList({
            ends_at: iso(HOUR / 2),
            prices: [{ variant_id: recorder.variantId, currency_code: "bdt", amount: 8000 }],
          });
          await mark(shown, { flash_deal: true });
          const later = await createList({
            prices: [{ variant_id: camera.variantId, currency_code: "bdt", amount: 4000 }],
          });
          await mark(later, { flash_deal: true, quantities: { [camera.id]: 2 } });
          expect((await storeDeal()).id).toBe(shown);
          expect(await cameraPrice()).toEqual({ amount: 4000, list: later });

          await order(2);
          await until(5000);
          expect(await logged(later, "price_list.flash_deal.sold_out")).toHaveLength(1);
        });

        it("a real order that reaches the quantity stops the deal price; audited; twice is once", async () => {
          const id = await createList();
          await mark(id, { flash_deal: true, quantities: { [camera.id]: 3 } });
          expect(await cameraPrice()).toEqual({ amount: 4000, list: id });

          await order(2);
          // Under the quantity: nothing changes.
          await new Promise((r) => setTimeout(r, 1500));
          expect(await cameraPrice()).toEqual({ amount: 4000, list: id });

          // One order takes the count past the quantity (2 + 2 against 3).
          await order(2);
          await until(5000);
          expect(await cameraPrice()).toEqual({ amount: 5000, list: null });
          // The other product keeps its deal price.
          expect(await row(recorder.id)).toMatchObject({ sold_out: false });
          expect(await row(camera.id)).toEqual({
            id: camera.id,
            quantity: 3,
            claimed: 3,
            sold_out: true,
          });

          const entries = await logged(id, "price_list.flash_deal.sold_out");
          expect(entries).toHaveLength(1);
          expect(entries[0]).toMatchObject({
            actor_user_id: null,
            entity_type: "price_list",
            before: { sold_out: [] },
            after: {
              sold_out: [camera.id],
              // The audit entry keeps the real count; shoppers never see more than the quantity.
              products: { [camera.id]: { quantity: 3, claimed: 4 } },
            },
          });
          expect(
            (entries[0]!.after as { removed_prices: Record<string, unknown[]> }).removed_prices[
              camera.id
            ],
          ).toEqual([
            expect.objectContaining({
              variant_id: camera.variantId,
              amount: 4000,
              currency_code: "bdt",
            }),
          ]);

          // Idempotent: running it again, and twice at once, changes nothing and logs nothing.
          const again = await Promise.all([sync(id), sync(id)]);
          expect(again.map((r) => r.result.changed)).toEqual([false, false]);
          expect(await audit(id, "price_list.flash_deal.sold_out")).toHaveLength(1);
          expect(await cameraPrice()).toEqual({ amount: 5000, list: null });

          // The widget still lists the product, so staff can raise its quantity.
          const view = await api.get(`/admin/price-lists/${id}/flash-deal`, {
            headers: manager.headers,
          });
          expect(
            view.data.flash_deal.products.find((p: { id: string }) => p.id === camera.id),
          ).toMatchObject({ quantity: 3, claimed: 3, sold_out: true, cap_blocked: false });
        });

        const savedCopy = async (id: string) => {
          const [list] = await getContainer()
            .resolve(Modules.PRICING)
            .listPriceLists({ id: [id] }, { select: ["id", "metadata"] });
          return (list!.metadata?.flash_sold_out ?? {}) as Record<string, unknown[]>;
        };
        const listPrices = async (id: string) =>
          (
            await getContainer()
              .resolve(Modules.PRICING)
              .listPrices({ price_list_id: [id] }, { select: ["id", "amount"], take: null })
          ).length;

        it("the sold-out check waits for a save of the same price list", async () => {
          const list = await createList();
          const lock = await holdPriceLock(getContainer(), list);
          let done = false;
          const checking = sync(list).then(() => (done = true));
          await new Promise((r) => setTimeout(r, 500));
          expect(done).toBe(false);
          await lock.release();
          await checking;
        });

        it("a failed write half way loses nothing, and the next run finishes the job", async () => {
          const id = await createList();
          // Staff set a quantity that is already reached, but the copy cannot be written.
          const pricing = getContainer().resolve(Modules.PRICING);
          await order(2);
          await mark(id, { flash_deal: true });
          const real = pricing.updatePriceLists.bind(pricing);
          let failures = 0;
          const spy = jest.spyOn(pricing, "updatePriceLists").mockImplementation(((
            ...args: Parameters<typeof real>
          ) => {
            const meta = (args[0] as { metadata?: Record<string, unknown> }[])[0]?.metadata;
            if (meta && "flash_sold_out" in meta && failures++ === 0) {
              return Promise.reject(new Error("write failed"));
            }
            return real(...args);
          }) as typeof pricing.updatePriceLists);
          try {
            const res = await mark(id, { quantities: { [camera.id]: 2 } });
            // The save itself went through; the cap check is reported, not thrown.
            expect(res.status).toBe(200);
            expect(res.data.warning).toMatch(/sold-out check could not run/);
            expect(res.data.flash_deal.products[0]).toMatchObject({ quantity: 2, sold_out: false });
            // Nothing was deleted, because the copy is written first.
            expect(await cameraPrice()).toEqual({ amount: 4000, list: id });
            expect(await savedCopy(id)).toEqual({});

            // The next run converges.
            expect((await sync(id)).result.changed).toBe(true);
            expect(await cameraPrice()).toEqual({ amount: 5000, list: null });
            expect(Object.keys(await savedCopy(id))).toEqual([camera.id]);
          } finally {
            spy.mockRestore();
          }
        });

        it("puts the kept prices back, without the rows that are not a price", async () => {
          const id = await createList();
          await order(2);
          await mark(id, { flash_deal: true, quantities: { [camera.id]: 2 } });
          const [kept] = (await savedCopy(id))[camera.id]! as object[];
          expect(kept).toBeDefined();
          // Written by hand: each of these made the check fail every time.
          const noCurrency = { ...kept, currency_code: undefined };
          const rows = [
            noCurrency,
            { ...kept, min_quantity: "two" },
            { ...kept, amount: -5 },
            kept,
          ];
          await getContainer()
            .resolve(Modules.PRICING)
            .updatePriceLists([{ id, metadata: { flash_sold_out: { [camera.id]: rows } } }]);

          const res = await mark(id, { quantities: { [camera.id]: 5 } });
          expect(res.data.warning).toBeUndefined();
          expect(await cameraPrice()).toEqual({ amount: 4000, list: id });
          expect(await savedCopy(id)).toEqual({});
        });

        it("repairs a copy that sits beside prices in the list, with the list as the truth", async () => {
          const id = await createList();
          await mark(id, { flash_deal: true, quantities: { [camera.id]: 2 } });
          await order(2);
          await until(5000);
          const copy = await savedCopy(id);

          // Staff add the sold-out product to the list again in Medusa's own form.
          const batch = await api.post(
            `/admin/price-lists/${id}/prices/batch`,
            { create: [{ variant_id: camera.variantId, currency_code: "bdt", amount: 3900 }] },
            { headers: manager.headers, ...ok },
          );
          expect(batch.status).toBe(200);
          // Still reached: the prices go again and the copy from the first time is kept.
          expect((await sync(id)).result.changed).toBe(true);
          expect(await cameraPrice()).toEqual({ amount: 5000, list: null });
          expect(await savedCopy(id)).toEqual(copy);

          // Added again and no longer reached: the copy is dropped and nothing is created twice.
          await api.post(
            `/admin/price-lists/${id}/prices/batch`,
            { create: [{ variant_id: camera.variantId, currency_code: "bdt", amount: 3900 }] },
            { headers: manager.headers, ...ok },
          );
          const before = await listPrices(id);
          await getContainer()
            .resolve(Modules.PRICING)
            .updatePriceLists([{ id, metadata: { flash_quantities: { [camera.id]: 50 } } }]);
          const { result } = await sync(id);
          expect(result.after).toMatchObject({ sold_out: [], already_in_list: [camera.id] });
          expect(await listPrices(id)).toBe(before);
          expect(await cameraPrice()).toEqual({ amount: 3900, list: id });
          expect(await savedCopy(id)).toEqual({});
        });

        it("a sold-out product whose variant was deleted does not block a save; its copy is dropped", async () => {
          const id = await createList();
          await mark(id, { flash_deal: true, quantities: { [camera.id]: 2 } });
          await order(2);
          await until(5000);
          await deleteProductsWorkflow(getContainer()).run({ input: { ids: [camera.id] } });

          const res = await mark(id, { quantities: { [camera.id]: 10, [recorder.id]: 5 } });
          expect(res.status).toBe(200);
          expect(res.data.warning).toBeUndefined();
          expect(await savedCopy(id)).toEqual({});
          const [entry] = await audit(id, "price_list.flash_deal.restored");
          expect(entry!.after).toMatchObject({
            sold_out: [],
            restored_prices: { [camera.id]: [] },
            dropped_variants: { [camera.id]: [camera.variantId] },
          });
          // The rest of the deal is untouched.
          expect((await storeDeal()).products).toEqual([
            { id: recorder.id, quantity: 5, claimed: 0, sold_out: false },
          ]);
        });

        it("a failed audit write undoes the removal", async () => {
          const id = await createList();
          await order(2);
          await mark(id, { flash_deal: true });
          await getContainer()
            .resolve(Modules.PRICING)
            .updatePriceLists([{ id, metadata: { flash_quantities: { [camera.id]: 2 } } }]);
          const auditLog = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
          // Only this entry fails (other entries, from earlier requests, may still be on their way).
          const real = auditLog.createAuditEntries.bind(auditLog);
          const spy = jest
            .spyOn(auditLog, "createAuditEntries")
            .mockImplementation(((...args: Parameters<typeof real>) =>
              (args[0] as { action?: string }).action === "price_list.flash_deal.sold_out"
                ? Promise.reject(new Error("audit down"))
                : real(...args)) as typeof auditLog.createAuditEntries);
          try {
            // The workflow rejects (with its own error object, not an Error).
            await expect(sync(id)).rejects.toBeDefined();
          } finally {
            spy.mockRestore();
          }
          expect(await cameraPrice()).toEqual({ amount: 4000, list: id });
          expect(await savedCopy(id)).toEqual({});
          expect(await listPrices(id)).toBe(2);
          expect(await audit(id, "price_list.flash_deal.sold_out")).toHaveLength(0);

          // With the audit log back, the same run goes through.
          expect((await sync(id)).result.changed).toBe(true);
          expect(await cameraPrice()).toEqual({ amount: 5000, list: null });
        });

        it("switching the flash mark off puts every held price back", async () => {
          const id = await createList();
          await mark(id, { flash_deal: true, quantities: { [camera.id]: 2 } });
          await order(2);
          await until(5000);
          const res = await mark(id, { flash_deal: false });
          expect(res.status).toBe(200);
          expect(res.data.flash_deal).toMatchObject({ enabled: false });
          // An ordinary sale again: the sale price applies, with no cap.
          expect(await cameraPrice()).toEqual({ amount: 4000, list: id });
          expect(await savedCopy(id)).toEqual({});
        });

        it("raising the quantity puts the deal price back, as the staff member; lowering stops it", async () => {
          const id = await createList();
          await mark(id, { flash_deal: true, quantities: { [camera.id]: 2 } });
          await order(2);
          await until(5000);

          const raised = await mark(id, { quantities: { [camera.id]: 10 } });
          expect(raised.status).toBe(200);
          expect(
            raised.data.flash_deal.products.find((p: { id: string }) => p.id === camera.id),
          ).toMatchObject({ quantity: 10, claimed: 2, sold_out: false });
          expect(await cameraPrice()).toEqual({ amount: 4000, list: id });
          const [restored] = await audit(id, "price_list.flash_deal.restored");
          expect(restored).toMatchObject({
            actor_user_id: manager.user.id,
            before: { sold_out: [camera.id] },
            after: { sold_out: [] },
          });

          // Staff lower the quantity to what is already ordered: the price stops at once.
          await mark(id, { quantities: { [camera.id]: 2 } });
          expect(await cameraPrice()).toEqual({ amount: 5000, list: null });
          // Removing the quantity removes the cap.
          await mark(id, { quantities: { [camera.id]: null } });
          expect(await cameraPrice()).toEqual({ amount: 4000, list: id });
        });

        it("a cancelled order that brings the count under the quantity puts the price back", async () => {
          const id = await createList();
          await mark(id, { flash_deal: true, quantities: { [camera.id]: 2 } });
          const placed = await order(2);
          await until(5000);
          const res = await api.post(
            `/admin/orders/${placed.order.id}/cancel`,
            {},
            { headers: manager.headers, ...ok },
          );
          expect(res.status).toBe(200);
          await until(4000);
          expect(await cameraPrice()).toEqual({ amount: 4000, list: id });
          // The price is put back first, the sold-out mark goes a moment later.
          for (let i = 0; i < 100 && Object.keys(await savedCopy(id)).length; i++)
            await new Promise((r) => setTimeout(r, 100));
          expect(await row(camera.id)).toMatchObject({ claimed: 0, sold_out: false });
        });
      });

      it("a price list for a customer group cannot be a flash deal and is never served", async () => {
        const container = getContainer();
        const [group] = await container
          .resolve(Modules.CUSTOMER)
          .createCustomerGroups([{ name: "Dealers" }]);
        const rules = { "customer.groups.id": [group!.id] };

        // Marking a list that has rules is refused.
        const grouped = await createList({ title: "Dealers only", rules });
        const res = await mark(grouped, { flash_deal: true });
        expect(res.status).toBe(400);
        expect(res.data.message).toMatch(/every shopper/);

        // A marked public list that later gets a group (in Medusa's own form) stops being served,
        // even though it would end first: the public deal is shown, and no id or count leaks.
        const leaky = await createList({
          title: "Becomes dealers only",
          ends_at: iso(HOUR / 2),
          prices: [{ variant_id: camera.variantId, currency_code: "bdt", amount: 3000 }],
        });
        const open = await createList({ title: "Public", ends_at: iso(2 * HOUR) });
        await mark(leaky, { flash_deal: true, quantities: { [camera.id]: 7 } });
        await mark(open, { flash_deal: true });
        expect((await storeDeal()).id).toBe(leaky);
        const edited = await api.post(
          `/admin/price-lists/${leaky}`,
          { rules },
          { headers: manager.headers, ...ok },
        );
        expect(edited.status).toBe(200);
        const deal = await storeDeal();
        expect(deal.id).toBe(open);
        expect(JSON.stringify(deal)).not.toContain(leaky);
        const view = await api.get(`/admin/price-lists/${leaky}/flash-deal`, {
          headers: manager.headers,
        });
        expect(view.data.flash_deal.showing).toBe(false);

        await mark(open, { flash_deal: false });
        expect(await storeDeal()).toBeNull();
      });

      it("names only products that are published and in the store's sales channel", async () => {
        const container = getContainer();
        const variant = {
          title: "Default",
          options: { Default: "Default" },
          manage_inventory: false,
          prices: [{ currency_code: "bdt", amount: 7000 }],
        };
        const base = { options: [{ title: "Default", values: ["Default"] }], variants: [variant] };
        const [channel] = await container
          .resolve(Modules.SALES_CHANNEL)
          .listSalesChannels({}, { take: 1 });
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              // Not released yet.
              {
                ...base,
                title: "Draft camera",
                status: ProductStatus.DRAFT,
                sales_channels: [{ id: channel!.id }],
              },
              // Published, but in no sales channel of the storefront's key.
              { ...base, title: "Other channel camera", status: ProductStatus.PUBLISHED },
            ],
          },
        });
        const id = await createList({
          prices: [
            { variant_id: camera.variantId, currency_code: "bdt", amount: 4000 },
            ...result.map((p) => ({
              variant_id: p.variants[0]!.id,
              currency_code: "bdt",
              amount: 6000,
            })),
          ],
        });
        const res = await mark(id, { flash_deal: true });
        // Staff see every product of the list.
        expect(res.data.flash_deal.products).toHaveLength(3);
        expect((await storeDeal()).products).toEqual([
          { id: camera.id, quantity: null, claimed: null, sold_out: false },
        ]);
      });

      it("needs prices.edit to change and prices.view to read", async () => {
        const id = await createList();
        const container = getContainer();
        const support = await staffUser(container, "support_readonly"); // prices.view only
        const writer = await staffUser(container, "writer"); // neither
        expect((await mark(id, { flash_deal: true }, support.headers)).status).toBe(403);
        expect((await mark(id, { flash_deal: true }, writer.headers)).status).toBe(403);
        const read = (headers: object) =>
          api.get(`/admin/price-lists/${id}/flash-deal`, { headers, ...ok });
        expect((await read(support.headers)).status).toBe(200);
        expect((await read(writer.headers)).status).toBe(403);
        expect(await storeDeal()).toBeNull();
        const audit = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ entity_id: id, action: "price_list.flash_deal.update" });
        expect(audit).toHaveLength(0);
      });
    });
  },
});
