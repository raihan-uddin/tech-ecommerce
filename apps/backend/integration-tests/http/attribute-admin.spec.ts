import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import {
  createApiKeysWorkflow,
  createProductCategoriesWorkflow,
  createProductsWorkflow,
} from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { ATTRIBUTE_MODULE } from "../../src/modules/attribute";
import type AttributeModuleService from "../../src/modules/attribute/service";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { DOOR_ATTRIBUTES, DOOR_FACTS_MESSAGE } from "../../src/lib/builder/attribute-rules";
import { CATALOGUE_ATTRIBUTES } from "../../src/lib/catalogue-attributes";
import { ATTRIBUTE_PRODUCT_UPDATED } from "../../src/workflows/attribute/set-product-attributes";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const ok = { validateStatus: () => true };
const options = (values: string[]) =>
  values.map((value) => ({ value, label: { en: value, bn: value } })) as unknown as Record<
    string,
    unknown
  >;

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("attribute admin: definitions and product spec values (#302)", () => {
      let service: AttributeModuleService;
      let productId: string;
      let categoryId: string;
      let ids: Record<string, string>;
      let writer: Awaited<ReturnType<typeof staffUser>>;

      beforeEach(async () => {
        const container = getContainer();
        await seedRoles(container);
        service = container.resolve(ATTRIBUTE_MODULE);
        writer = await staffUser(container, "writer"); // catalogue.view + catalogue.edit_content
        const { result: cats } = await createProductCategoriesWorkflow(container).run({
          input: { product_categories: [{ name: "IP Camera", is_active: true }] },
        });
        categoryId = cats[0]!.id;
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Bullet 4MP",
                status: ProductStatus.PUBLISHED,
                category_ids: [categoryId],
                options: [{ title: "Default", values: ["Default"] }],
                variants: [
                  {
                    title: "Default",
                    options: { Default: "Default" },
                    manage_inventory: false,
                    prices: [{ currency_code: "bdt", amount: 3000 }],
                  },
                ],
              },
            ],
          },
        });
        productId = result[0]!.id;
        const created = await service.createAttributes([
          {
            key: "resolution_mp",
            label: { en: "Resolution", bn: "রেজোলিউশন" },
            type: "number",
            unit: "MP",
            is_filter: true,
          },
          {
            key: "power",
            label: { en: "Power", bn: "পাওয়ার" },
            type: "enum_multi",
            options: options(["poe", "12v"]),
          },
          {
            key: "lens",
            label: { en: "Lens", bn: "লেন্স" },
            type: "enum",
            options: options(["2.8mm", "3.6mm"]),
          },
          { key: "audio", label: { en: "Audio", bn: "অডিও" }, type: "boolean" },
          { key: "nvr_bays", label: { en: "HDD bays", bn: "HDD বে" }, type: "number" }, // not in the category
        ]);
        ids = Object.fromEntries(created.map((a) => [a.key, a.id]));
        await service.createCategoryAttributes([
          { category_id: categoryId, attribute_id: ids.lens!, rank: 2 },
          { category_id: categoryId, attribute_id: ids.resolution_mp!, rank: 1, display: "range" },
          { category_id: categoryId, attribute_id: ids.power!, rank: 3 },
          { category_id: categoryId, attribute_id: ids.audio!, rank: 4, is_facet: false },
        ]);
      });

      const path = () => `/admin/products/${productId}/attributes`;
      const set = (values: object[], h = writer.headers) =>
        api.post(path(), { values }, { headers: h, ...ok });

      it("GET /admin/attributes: all, or one category's in facet order with facet settings", async () => {
        const all = await api.get("/admin/attributes", { headers: writer.headers, ...ok });
        expect(all.status).toBe(200);
        expect(all.data.attributes.map((a: { key: string }) => a.key)).toEqual([
          "audio",
          "lens",
          "nvr_bays",
          "power",
          "resolution_mp",
        ]);
        const cat = await api.get(`/admin/attributes?category_id=${categoryId}`, {
          headers: writer.headers,
          ...ok,
        });
        expect(cat.data.attributes.map((a: { key: string }) => a.key)).toEqual([
          "resolution_mp",
          "lens",
          "power",
          "audio",
        ]);
        expect(cat.data.attributes[0]).toMatchObject({
          unit: "MP",
          is_filter: true,
          category: { rank: 1, is_facet: true, display: "range" },
        });
        expect(cat.data.attributes[3].category.is_facet).toBe(false);
      });

      it("GET/POST product attributes: typed full replace, audited, event emitted", async () => {
        const empty = await api.get(path(), { headers: writer.headers, ...ok });
        expect(empty.status).toBe(200);
        expect(empty.data.values).toEqual([]);
        expect(empty.data.attributes.map((a: { key: string }) => a.key)).toEqual([
          "resolution_mp",
          "lens",
          "power",
          "audio",
        ]);
        expect(Object.keys(empty.data.attributes[0]).sort()).toEqual(
          ["id", "key", "label", "options", "type", "unit"].sort(),
        );

        const eventBus = getContainer().resolve(Modules.EVENT_BUS);
        const emit = jest.spyOn(eventBus, "emit");
        const res = await set([
          { attribute_id: ids.resolution_mp, value: 4 },
          { attribute_id: ids.power, value: ["poe", "12v"] },
          { attribute_id: ids.lens, value: "2.8mm" },
          { attribute_id: ids.audio, value: false },
        ]);
        expect(res.status).toBe(200);
        const byAttr = Object.fromEntries(
          res.data.values.map((v: { attribute_id: string }) => [v.attribute_id, v]),
        );
        expect(byAttr[ids.resolution_mp!]).toMatchObject({ value_number: 4, value_text: null });
        expect(byAttr[ids.power!].value_list.sort()).toEqual(["12v", "poe"]);
        expect(byAttr[ids.lens!]).toMatchObject({ value_text: "2.8mm" });
        expect(byAttr[ids.audio!]).toMatchObject({ value_bool: false });
        const events = emit.mock.calls
          .flatMap(([m]) => (Array.isArray(m) ? m : [m]))
          .filter((m) => (m as { name: string }).name === ATTRIBUTE_PRODUCT_UPDATED);
        expect(events.map((e) => (e as { data: object }).data)).toEqual([
          { product_id: productId },
        ]);
        emit.mockRestore();

        // Full replace: only lens stays.
        const replaced = await set([{ attribute_id: ids.lens, value: "3.6mm" }]);
        expect(replaced.data.values).toEqual([
          {
            attribute_id: ids.lens,
            value_text: "3.6mm",
            value_list: null,
            value_number: null,
            value_bool: null,
          },
        ]);

        const audit = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = await audit.listAuditEntries(
          { entity_id: productId, action: "product.attributes.update" },
          { order: { created_at: "ASC" } },
        );
        expect(entries).toHaveLength(2);
        expect(entries[1]).toMatchObject({
          actor_user_id: writer.user.id,
          actor_role: "writer",
          before: { resolution_mp: 4, lens: "2.8mm", audio: false },
          after: { lens: "3.6mm" },
        });
      });

      it("a value for an attribute outside the product's categories is listed, so it is kept", async () => {
        await set([{ attribute_id: ids.nvr_bays, value: 2 }]);
        const res = await api.get(path(), { headers: writer.headers, ...ok });
        expect(res.data.attributes.map((a: { key: string }) => a.key)).toContain("nvr_bays");
      });

      it("a PoE switch also lists its uplink attributes, checked like the import (issue 1518)", async () => {
        const created = await service.createAttributes(
          (["poe_ports", "uplink_ports", "uplink_speed_mbps"] as const).map((key) => ({
            key,
            label: { en: key, bn: "" },
            type: "number" as const,
            is_filter: false,
            is_builder_attr: true,
          })),
        );
        const id = Object.fromEntries(created.map((a) => [a.key, a.id]));
        const keys = async () =>
          (
            (await api.get(path(), { headers: writer.headers, ...ok })).data.attributes as {
              key: string;
            }[]
          ).map((a) => a.key);
        // Not a PoE switch (no poe_ports): not listed.
        expect(await keys()).not.toContain("uplink_ports");
        expect((await set([{ attribute_id: id.poe_ports, value: 16 }])).status).toBe(200);
        expect(await keys()).toEqual(expect.arrayContaining(["uplink_ports", "uplink_speed_mbps"]));
        for (const [key, value] of [
          ["uplink_speed_mbps", 1200],
          ["uplink_speed_mbps", "1200"],
          ["uplink_ports", 1.5],
        ] as const) {
          const res = await set([
            { attribute_id: id.poe_ports, value: 16 },
            { attribute_id: id[key], value },
          ]);
          expect([key, value, res.status]).toEqual([key, value, 400]);
          expect(res.data.message).toContain(key);
        }
        const good = await set([
          { attribute_id: id.poe_ports, value: 16 },
          { attribute_id: id.uplink_ports, value: 2 },
          { attribute_id: id.uplink_speed_mbps, value: 1000 },
        ]);
        expect(good.status).toBe(200);
        expect(good.data.values).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ attribute_id: id.uplink_ports, value_number: 2 }),
            expect.objectContaining({ attribute_id: id.uplink_speed_mbps, value_number: 1000 }),
          ]),
        );
      });

      it("door fields (issue 606): offered on any product, listed once it has one of them", async () => {
        const owner = await staffUser(getContainer(), "owner");
        const read = async (who = owner) =>
          (await api.get(path(), { headers: who.headers, ...ok })).data as {
            attributes: { key: string }[];
            door_attributes: { key: string }[];
            read_only: string[];
          };
        const keys = (list: { key: string }[]) => list.map((a) => a.key);
        // A shop whose attributes were never imported has none to offer.
        expect((await read()).door_attributes).toEqual([]);

        const seeds = CATALOGUE_ATTRIBUTES.filter((a) =>
          (DOOR_ATTRIBUTES as readonly string[]).includes(a.key),
        );
        const created = await service.createAttributes(seeds as never);
        const id = Object.fromEntries(
          (created as unknown as { id: string; key: string }[]).map((a) => [a.key, a.id]),
        );
        const before = await read();
        expect(keys(before.door_attributes)).toEqual([...DOOR_ATTRIBUTES]);
        expect(keys(before.attributes)).not.toContain("door_part");

        // The safety rules rest on these facts: a content writer cannot set them, nor sees them.
        const lock = [
          { attribute_id: id.door_part, value: "lock" },
          { attribute_id: id.lock_fail_mode, value: "fail_safe" },
          { attribute_id: id.terminal_functions, value: ["attendance", "access"] },
        ];
        const refused = await set(lock);
        expect([refused.status, refused.data.message]).toEqual([403, DOOR_FACTS_MESSAGE]);
        expect((await read(writer)).door_attributes).toEqual([]);
        const saved = await set(lock, owner.headers);
        expect(saved.status).toBe(200);
        expect(saved.data.door_attributes).toEqual([]);
        expect(keys(saved.data.attributes).slice(-5).sort()).toEqual([...DOOR_ATTRIBUTES].sort());
        expect(saved.data.read_only).toEqual([]);
        expect(
          (await set([{ attribute_id: id.door_part, value: "bell" }], owner.headers)).status,
        ).toBe(400);

        // Afterwards the writer reads them, and saves the other values with them unchanged only.
        const seen = await read(writer);
        expect(seen.read_only.sort()).toEqual(Object.values(id).sort());
        const lens = { attribute_id: ids.lens, value: "2.8mm" };
        const reordered = { attribute_id: id.terminal_functions, value: ["access", "attendance"] };
        expect((await set([...lock.slice(0, 2), reordered, lens])).status).toBe(200);
        for (const values of [
          [lens],
          [
            ...lock.slice(0, 1),
            lock[2]!,
            { attribute_id: id.lock_fail_mode, value: "fail_secure" },
          ],
          [...lock, { attribute_id: id.door_relay, value: true }],
        ]) {
          expect((await set(values)).status).toBe(403);
        }
        const csv = `handle,lock_fail_mode\nbullet-4mp,fail_secure\n`;
        for (const dry_run of [true, false]) {
          const file = await api.post(
            "/admin/spec-import",
            { csv, dry_run },
            { headers: writer.headers, ...ok },
          );
          expect([file.status, file.data.message]).toEqual([403, DOOR_FACTS_MESSAGE]);
        }
        const other = await api.post(
          "/admin/spec-import",
          { csv: "handle,lens\nbullet-4mp,3.6mm\n" },
          { headers: writer.headers, ...ok },
        );
        expect(other.data).toMatchObject({ updated: 1, errors: [] });
        expect((await read()).attributes).toEqual(expect.arrayContaining(seen.attributes));
        const mode = (await service.listProductAttributeValues({
          product_id: productId,
          attribute_id: id.lock_fail_mode,
        })) as unknown as { value_text: string }[];
        expect(mode.map((v) => v.value_text)).toEqual(["fail_safe"]);

        // The attribute itself (its option names): builder.edit too, not catalogue.edit alone.
        const manager = await staffUser(getContainer(), "manager");
        const swapped = {
          options: [
            { value: "fail_safe", label: { en: "Locked in a power cut" } },
            { value: "fail_secure", label: { en: "Open in a power cut" } },
          ],
        };
        const rename = (who: typeof owner, body: object) =>
          api.post(`/admin/attributes/${id.lock_fail_mode}`, body, { headers: who.headers, ...ok });
        const no = await rename(manager, swapped);
        expect([no.status, no.data.message]).toEqual([403, DOOR_FACTS_MESSAGE]);
        const list = async (who: typeof owner) =>
          (await api.get("/admin/attributes", { headers: who.headers, ...ok })).data;
        const listed = await list(manager);
        expect(listed.read_only.sort()).toEqual(Object.values(id).sort());
        expect(
          listed.attributes.find((a: { key: string }) => a.key === "lock_fail_mode").options,
        ).toEqual(seeds.find((a) => a.key === "lock_fail_mode")!.options);
        expect((await rename(owner, { label: { en: "In a power cut" } })).status).toBe(200);
        expect((await list(owner)).read_only).toEqual([]);
      });

      it("a door fact saved while a content writer's save waits is not undone by it (issue 606)", async () => {
        const container = getContainer();
        const [part] = (await service.createAttributes(
          CATALOGUE_ATTRIBUTES.filter((a) => a.key === "door_part") as never,
        )) as unknown as { id: string }[];
        const door = { attribute_id: part!.id, value: "lock" };
        const owner = await staffUser(container, "owner");
        expect((await set([door], owner.headers)).status).toBe(200);

        type Raw = { raw: (sql: string, b?: unknown[]) => Promise<{ rows: unknown[] }> };
        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Raw & {
          transaction: (fn: (trx: Raw) => Promise<void>) => Promise<void>;
        };
        let saving: ReturnType<typeof set> | undefined;
        await pg.transaction(async (trx) => {
          await trx.raw(
            `select pg_advisory_xact_lock(hashtext('technova.product_attributes'), hashtext(?))`,
            [productId],
          );
          // The writer's form still has the old value; the save waits for the one that is running.
          saving = set([door, { attribute_id: ids.lens, value: "2.8mm" }]);
          for (;;) {
            const { rows } = await pg.raw(
              `select 1 from pg_locks where locktype = 'advisory' and not granted
                 and database = (select oid from pg_database where datname = current_database())`,
            );
            if (rows.length) break;
            await new Promise((r) => setTimeout(r, 50));
          }
          await trx.raw(
            `update product_attribute_value set value_text = 'exit_button'
              where product_id = ? and attribute_id = ?`,
            [productId, part!.id],
          );
        });
        expect((await saving!).status).toBe(403);
        const values = await service.listProductAttributeValues({ product_id: productId });
        expect(values.map((v) => v.value_text)).toEqual(["exit_button"]);
      });

      it("a failed save is undone, but never over somebody else's save (issue 1997)", async () => {
        const container = getContainer();
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
        const manager = await staffUser(container, "manager");
        const stored = async () =>
          Object.fromEntries(
            (
              await service.listProductAttributeValues(
                { product_id: productId },
                { relations: ["attribute"] },
              )
            ).map((v) => [v.attribute.key, v.value_text ?? Number(v.value_number)]),
          );
        const entries = () =>
          audit.listAuditEntries({ action: "product.attributes.update", entity_id: productId });
        expect((await set([{ attribute_id: ids.lens, value: "2.8mm" }])).status).toBe(200);

        const write = audit.createAuditEntries.bind(audit);
        const spy = jest.spyOn(audit, "createAuditEntries");
        const warn = jest.spyOn(logger, "warn");
        const notUndone = () =>
          warn.mock.calls.filter(([line]) => String(line).includes("was not undone"));
        try {
          // The audit entry fails after the values are written: the old values come back.
          spy.mockRejectedValueOnce(new Error("db down"));
          const alone = await set([{ attribute_id: ids.resolution_mp, value: 4 }]);
          expect(alone.status).toBeGreaterThanOrEqual(500);
          expect(await stored()).toEqual({ lens: "2.8mm" });
          expect(notUndone()).toHaveLength(0);

          // Two savers. The first one's values are written; before its audit entry fails, a
          // second staff member saves the same product, and that save succeeds.
          let second: { status: number } | undefined;
          spy.mockImplementationOnce(async () => {
            spy.mockImplementation(write as never);
            second = await set(
              [
                { attribute_id: ids.lens, value: "3.6mm" },
                { attribute_id: ids.resolution_mp, value: 8 },
              ],
              manager.headers,
            );
            throw new Error("db down");
          });
          const first = await set([{ attribute_id: ids.resolution_mp, value: 4 }]);
          expect(first.status).toBeGreaterThanOrEqual(500);
          expect(second?.status).toBe(200);
          // The second save stays, and the log says that the first was not undone.
          expect(await stored()).toEqual({ lens: "3.6mm", resolution_mp: 8 });
          expect(notUndone()).toHaveLength(1);
          expect(String(notUndone()[0]![0])).toContain(productId);
          // The activity log has the two saves that went through, the second one last.
          const log = await entries();
          expect(log).toHaveLength(2);
          expect(log.map((e) => e.after)).toContainEqual({ lens: "3.6mm", resolution_mp: 8 });
        } finally {
          spy.mockRestore();
          warn.mockRestore();
        }
      });

      it("validation: wrong type, unknown option, unknown or repeated attribute → 400, no change", async () => {
        await set([{ attribute_id: ids.lens, value: "2.8mm" }]);
        const bad = [
          [{ attribute_id: ids.resolution_mp, value: "four" }],
          [{ attribute_id: ids.lens, value: "12mm" }],
          [{ attribute_id: ids.power, value: [] }],
          [{ attribute_id: ids.audio, value: "yes" }],
          [{ attribute_id: "attr_missing", value: 1 }],
          [
            { attribute_id: ids.lens, value: "2.8mm" },
            { attribute_id: ids.lens, value: "3.6mm" },
          ],
          [{ attribute_id: ids.lens, value: { nested: true } }],
        ];
        for (const values of bad) expect((await set(values)).status).toBe(400);
        expect((await api.post(path(), {}, { headers: writer.headers, ...ok })).status).toBe(400);
        const after = await api.get(path(), { headers: writer.headers, ...ok });
        expect(after.data.values).toEqual([
          expect.objectContaining({ attribute_id: ids.lens, value_text: "2.8mm" }),
        ]);
        expect(
          (
            await api.get("/admin/products/prod_missing/attributes", {
              headers: writer.headers,
              ...ok,
            })
          ).status,
        ).toBe(404);
      });

      it("permissions: catalogue.view reads, catalogue.edit_content writes", async () => {
        const container = getContainer();
        const sales = await staffUser(container, "sales_showroom"); // catalogue.view only
        expect((await api.get(path(), { headers: sales.headers, ...ok })).status).toBe(200);
        expect((await api.get("/admin/attributes", { headers: sales.headers, ...ok })).status).toBe(
          200,
        );
        expect(
          (await set([{ attribute_id: ids.lens, value: "2.8mm" }], sales.headers)).status,
        ).toBe(403);
        const content = await staffUser(container, "content_seo");
        expect(
          (await set([{ attribute_id: ids.lens, value: "2.8mm" }], content.headers)).status,
        ).toBe(200);
      });

      it("issue 2347: expected_version refuses a save over values that changed meanwhile (409)", async () => {
        const read = async () => (await api.get(path(), { headers: writer.headers, ...ok })).data;
        const save = (values: object[], expected_version?: unknown, h = writer.headers) =>
          api.post(path(), { values, expected_version }, { headers: h, ...ok });
        const audits = async () =>
          (
            await getContainer()
              .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
              .listAuditEntries({ entity_id: productId, action: "product.attributes.update" })
          ).length;

        const first = await read();
        expect(first.version).toMatch(/^[0-9a-f]{32}$/);
        const saved = await save([{ attribute_id: ids.lens, value: "2.8mm" }], first.version);
        expect(saved.status).toBe(200);
        expect(saved.data.version).not.toBe(first.version);
        expect((await read()).version).toBe(saved.data.version);

        // An editor still holding the first version: refused, nothing written, not audited.
        const count = await audits();
        const stale = await save([{ attribute_id: ids.lens, value: "3.6mm" }], first.version);
        expect(stale.status).toBe(409);
        expect(stale.data).toEqual({
          type: "conflict",
          code: "attributes_changed",
          message: expect.stringMatching(/changed while you were editing/),
          version: saved.data.version,
        });
        expect((await read()).values).toEqual([
          expect.objectContaining({ attribute_id: ids.lens, value_text: "2.8mm" }),
        ]);
        expect(await audits()).toBe(count);

        // Saving the same values again leaves the version as it was; no precondition: as before.
        const same = await save([{ attribute_id: ids.lens, value: "2.8mm" }], saved.data.version);
        expect(same.data.version).toBe(saved.data.version);
        expect((await save([{ attribute_id: ids.audio, value: true }])).status).toBe(200);

        // Validation and rights come first.
        expect((await save([], "")).status).toBe(400);
        expect((await save([], 7)).status).toBe(400);
        const sales = await staffUser(getContainer(), "sales_showroom");
        expect((await save([], (await read()).version, sales.headers)).status).toBe(403);
      });

      it("issue 2347: of two saves sent at once with the same version, exactly one gets through", async () => {
        const { version } = (await api.get(path(), { headers: writer.headers, ...ok })).data;
        const bodies = [
          [{ attribute_id: ids.lens, value: "2.8mm" }],
          [
            { attribute_id: ids.lens, value: "3.6mm" },
            { attribute_id: ids.audio, value: true },
          ],
        ];
        const results = await Promise.all(
          bodies.map((values) =>
            api.post(
              path(),
              { values, expected_version: version },
              { headers: writer.headers, ...ok },
            ),
          ),
        );
        expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
        const won = results.find((r) => r.status === 200)!;
        const lost = results.find((r) => r.status === 409)!;
        const now = (await api.get(path(), { headers: writer.headers, ...ok })).data;
        expect(now.values).toEqual(won.data.values);
        expect(lost.data.version).toBe(now.version);
        const entries = await getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ entity_id: productId, action: "product.attributes.update" });
        expect(entries).toHaveLength(1);
      });

      it("facet display chip is saved, audited, and returned by the store facets route", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "manager");
        const post = (body: object, headers = manager.headers, id = categoryId) =>
          api.post(`/admin/categories/${id}/attributes`, body, { headers, ...ok });

        expect((await post({ attribute_id: ids.lens, display: "pills" })).status).toBe(400);
        expect(
          (await post({ attribute_id: ids.lens, display: "chip" }, writer.headers)).status,
        ).toBe(403);
        expect(
          (await post({ attribute_id: ids.lens, display: "chip" }, manager.headers, "pcat_missing"))
            .status,
        ).toBe(404);
        expect((await post({ attribute_id: ids.nvr_bays, display: "chip" })).status).toBe(404);

        // Everything audited for this category from here on (issue 1082: once, not twice).
        const since = new Date();
        const saved = await post({ attribute_id: ids.lens, display: "chip" });
        expect(saved.status).toBe(200);
        expect(saved.data.category_attribute).toMatchObject({
          category_id: categoryId,
          attribute_id: ids.lens,
          rank: 2,
          is_facet: true,
          display: "chip",
        });

        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = await audit.listAuditEntries(
          { entity_id: categoryId, action: "category.attributes.update" },
          { order: { created_at: "ASC" } },
        );
        expect(entries).toHaveLength(1);
        // The route audits in its own workflow; the generic middleware must not add a second entry
        // (it would be "categories.attributes", written after the response, so wait for it).
        const forCategory = async () =>
          (await audit.listAuditEntries({ entity_id: categoryId })).filter(
            (e) => new Date(e.created_at) >= since,
          );
        for (let i = 0; i < 10 && (await forCategory()).length < 2; i++) {
          await new Promise((r) => setTimeout(r, 150));
        }
        expect((await forCategory()).map((e) => e.action)).toEqual(["category.attributes.update"]);
        expect(entries[0]).toMatchObject({
          actor_user_id: manager.user.id,
          actor_role: "manager",
          entity_type: "product_category",
          before: { attribute_id: ids.lens, attribute: "lens", display: "checkbox" },
          after: { attribute_id: ids.lens, attribute: "lens", display: "chip" },
        });

        const [category] = await container
          .resolve(Modules.PRODUCT)
          .listProductCategories({ id: categoryId }, { select: ["handle"], take: 1 });
        const { result } = await createApiKeysWorkflow(container).run({
          input: { api_keys: [{ title: "Storefront", type: "publishable", created_by: "" }] },
        });
        const store = await api.get(`/store/categories/${category!.handle}/facets`, {
          headers: { "x-publishable-api-key": result[0]!.token },
          ...ok,
        });
        expect(store.status).toBe(200);
        const byKey = Object.fromEntries(store.data.facets.map((f: { key: string }) => [f.key, f]));
        expect(byKey.lens).toMatchObject({ display: "chip" });
        expect(byKey.resolution_mp).toMatchObject({ display: "range" });
      });

      it("filters are switched on and off and reordered; the store facets route follows; audited (issue 1078)", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "manager");
        const post = (body: object, headers = manager.headers) =>
          api.post(`/admin/categories/${categoryId}/attributes`, body, { headers, ...ok });
        const [category] = await container
          .resolve(Modules.PRODUCT)
          .listProductCategories({ id: categoryId }, { select: ["handle"], take: 1 });
        const { result } = await createApiKeysWorkflow(container).run({
          input: { api_keys: [{ title: "Storefront", type: "publishable", created_by: "" }] },
        });
        const storeFacets = async () =>
          (
            await api.get(`/store/categories/${category!.handle}/facets`, {
              headers: { "x-publishable-api-key": result[0]!.token },
            })
          ).data.facets.map((f: { key: string }) => f.key);
        expect(await storeFacets()).toEqual(["resolution_mp", "lens", "power"]);

        // Refused: nothing to change, a Writer, a list that is not the category's own.
        expect((await post({ attribute_id: ids.lens })).status).toBe(400);
        expect((await post({ attribute_id: ids.lens, is_facet: "no" })).status).toBe(400);
        expect((await post({ attribute_id: ids.lens, order: [ids.lens] })).status).toBe(400);
        expect(
          (await post({ attribute_id: ids.lens, is_facet: false }, writer.headers)).status,
        ).toBe(403);
        expect((await post({ order: [ids.lens] }, writer.headers)).status).toBe(403);
        for (const order of [
          [ids.lens, ids.power, ids.audio],
          [ids.lens, ids.lens, ids.power, ids.audio],
          [ids.lens, ids.resolution_mp, ids.power, ids.nvr_bays],
        ]) {
          expect((await post({ order })).status).toBe(400);
        }
        expect(await storeFacets()).toEqual(["resolution_mp", "lens", "power"]);

        // Off, and a hidden one on.
        const off = await post({ attribute_id: ids.lens, is_facet: false });
        expect(off.status).toBe(200);
        expect(off.data.category_attribute).toMatchObject({ is_facet: false, display: "checkbox" });
        expect((await post({ attribute_id: ids.audio, is_facet: true })).status).toBe(200);
        expect(await storeFacets()).toEqual(["resolution_mp", "power", "audio"]);

        // A new order of all four.
        const order = [ids.audio, ids.power, ids.lens, ids.resolution_mp];
        const moved = await post({ order });
        expect(moved.status).toBe(200);
        expect(
          moved.data.category_attributes.map((l: { attribute_id: string; rank: number }) => [
            l.attribute_id,
            l.rank,
          ]),
        ).toEqual(order.map((id, rank) => [id, rank]));
        expect(await storeFacets()).toEqual(["audio", "power", "resolution_mp"]);
        const admin = await api.get(`/admin/attributes?category_id=${categoryId}`, {
          headers: writer.headers,
        });
        expect(admin.data.attributes.map((a: { key: string }) => a.key)).toEqual([
          "audio",
          "power",
          "lens",
          "resolution_mp",
        ]);

        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = await audit.listAuditEntries(
          { entity_id: categoryId, action: "category.attributes.update" },
          { order: { created_at: "ASC" } },
        );
        expect(entries.map((e) => [e.before, e.after])).toEqual([
          [
            { attribute_id: ids.lens, attribute: "lens", is_facet: true },
            { attribute_id: ids.lens, attribute: "lens", is_facet: false },
          ],
          [
            { attribute_id: ids.audio, attribute: "audio", is_facet: false },
            { attribute_id: ids.audio, attribute: "audio", is_facet: true },
          ],
          [
            { order: ["resolution_mp", "lens", "power", "audio"] },
            { order: ["audio", "power", "lens", "resolution_mp"] },
          ],
        ]);

        // A failed audit write undoes the change.
        const spy = jest
          .spyOn(audit, "createAuditEntries")
          .mockRejectedValueOnce(new Error("db down"));
        const failed = await post({ order: [...order].reverse() });
        spy.mockRestore();
        expect(failed.status).toBeGreaterThanOrEqual(400);
        expect(await storeFacets()).toEqual(["audio", "power", "resolution_mp"]);
      });

      it("issue 1125: a filter is added and removed; the store facets route follows; audited; writers may not", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "manager");
        const post = (body: object, headers = manager.headers) =>
          api.post(`/admin/categories/${categoryId}/attributes`, body, { headers, ...ok });
        const [category] = await container
          .resolve(Modules.PRODUCT)
          .listProductCategories({ id: categoryId }, { select: ["handle"], take: 1 });
        const { result } = await createApiKeysWorkflow(container).run({
          input: { api_keys: [{ title: "Storefront", type: "publishable", created_by: "" }] },
        });
        const storeFacets = async () =>
          (
            await api.get(`/store/categories/${category!.handle}/facets`, {
              headers: { "x-publishable-api-key": result[0]!.token },
            })
          ).data.facets.map((f: { key: string }) => f.key);

        expect((await post({ add: ids.nvr_bays }, writer.headers)).status).toBe(403);
        const added = await post({ add: ids.nvr_bays });
        expect(added.status).toBe(201);
        expect(added.data.category_attribute).toMatchObject({
          attribute_id: ids.nvr_bays,
          is_facet: true,
          display: "range",
        });
        expect(await storeFacets()).toEqual(["resolution_mp", "lens", "power", "nvr_bays"]);
        expect((await post({ add: ids.nvr_bays })).status).toBe(400);

        expect((await post({ remove: ids.lens })).status).toBe(200);
        expect(await storeFacets()).toEqual(["resolution_mp", "power", "nvr_bays"]);
        expect((await post({ remove: ids.lens })).status).toBe(404);

        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = await audit.listAuditEntries(
          { entity_id: categoryId, action: "category.attributes.update" },
          { order: { created_at: "ASC" } },
        );
        expect(entries.map((e) => e.after)).toEqual([
          expect.objectContaining({ attribute: "nvr_bays", linked: true }),
          expect.objectContaining({ attribute: "lens", linked: false }),
        ]);
      });

      it("issue 194: a number attribute says which way is better; not a list; audited", async () => {
        const manager = await staffUser(getContainer(), "manager");
        const edit = (body: object, id: string) =>
          api.post(`/admin/attributes/${id}`, body, { headers: manager.headers, ...ok });
        const res = await edit({ better: "higher" }, ids.resolution_mp!);
        expect(res.status).toBe(200);
        expect(res.data.attribute.better).toBe("higher");
        const listed = await api.get("/admin/attributes", { headers: manager.headers, ...ok });
        expect(
          listed.data.attributes.find((a: { key: string }) => a.key === "resolution_mp").better,
        ).toBe("higher");
        // A list attribute has no direction; an unknown direction is refused.
        expect((await edit({ better: "lower" }, ids.lens!)).status).toBe(400);
        expect((await edit({ better: "bigger" }, ids.resolution_mp!)).status).toBe(400);
        // null switches it off.
        expect((await edit({ better: null }, ids.resolution_mp!)).data.attribute.better).toBeNull();
        const audit = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = await audit.listAuditEntries({
          entity_id: ids.resolution_mp!,
          action: "attribute.update",
        });
        expect(entries).toHaveLength(2);
      });

      it("issue 1125: an attribute's labels, unit and options are edited; an option in use is kept; audited", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "manager");
        const edit = (body: object, id = ids.lens!, headers = manager.headers) =>
          api.post(`/admin/attributes/${id}`, body, { headers, ...ok });
        await set([{ attribute_id: ids.lens, value: "2.8mm" }]);

        expect((await edit({ unit: "mm" }, ids.lens, writer.headers)).status).toBe(403);
        const res = await edit({
          label: { en: "Lens size", bn: "লেন্সের মাপ" },
          unit: "mm",
          options: [
            { value: "2.8mm", label: { en: "2.8 mm", bn: "২.৮ মিমি" } },
            { value: "3.6mm", label: { en: "3.6 mm" } },
            { value: "6mm", label: { en: "6 mm" } },
          ],
        });
        expect(res.status).toBe(200);
        expect(res.data.attribute).toMatchObject({
          key: "lens",
          type: "enum",
          label: { en: "Lens size", bn: "লেন্সের মাপ" },
          unit: "mm",
        });
        expect(res.data.attribute.options.map((o: { value: string }) => o.value)).toEqual([
          "2.8mm",
          "3.6mm",
          "6mm",
        ]);

        // 2.8mm is on a product: it cannot go. 3.6mm is unused: it can.
        const blocked = await edit({ options: [{ value: "6mm", label: { en: "6 mm" } }] });
        expect(blocked.status).toBe(400);
        expect(blocked.data.message).toMatch(/Still used by products: 2\.8mm \(1\)/);
        expect(
          (await edit({ options: [{ value: "2.8mm", label: { en: "2.8 mm" } }] })).status,
        ).toBe(200);
        // Options only on list attributes; a value may not contain | or ,
        expect(
          (await edit({ options: [{ value: "x", label: { en: "x" } }] }, ids.resolution_mp)).status,
        ).toBe(400);
        expect((await edit({ options: [{ value: "a|b", label: { en: "x" } }] })).status).toBe(400);

        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = await audit.listAuditEntries({
          entity_id: ids.lens!,
          action: "attribute.update",
        });
        expect(entries).toHaveLength(2);
        expect(entries.map((e) => e.actor_user_id)).toEqual([manager.user.id, manager.user.id]);
      });

      it("removing an attribute's Bangla label removes it", async () => {
        const manager = await staffUser(getContainer(), "manager");
        const edit = (body: object) =>
          api.post(`/admin/attributes/${ids.lens!}`, body, { headers: manager.headers, ...ok });
        await edit({ label: { en: "Lens size", bn: "লেন্সের মাপ" } });
        expect((await edit({ label: { en: "Lens size" } })).status).toBe(200);
        const listed = await api.get("/admin/attributes", { headers: manager.headers, ...ok });
        const label = listed.data.attributes.find((a: { key: string }) => a.key === "lens").label;
        expect(label.en).toBe("Lens size");
        expect(label.bn || null).toBeNull();

        // Saving the same form again changes nothing, so it logs nothing.
        expect((await edit({ label: { en: "Lens size" } })).status).toBe(200);
        const entries = await getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ entity_id: ids.lens!, action: "attribute.update" });
        expect(entries).toHaveLength(2);
      });

      it("issue 1500: a spec group is saved and cleared; a changed label or rank moves the whole group; audited", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "manager");
        const edit = (body: object, id: string, headers = manager.headers) =>
          api.post(`/admin/attributes/${id}`, body, { headers, ...ok });
        const image = { key: "image", label: { en: "Image", bn: "ছবি" }, rank: 10 };

        expect((await edit({ spec_group: image }, ids.lens!, writer.headers)).status).toBe(403);
        const saved = await edit({ spec_group: image }, ids.resolution_mp!);
        expect(saved.status).toBe(200);
        expect(saved.data.attribute.spec_group).toEqual(image);
        expect((await edit({ spec_group: image }, ids.lens!)).status).toBe(200);
        const listed = await api.get("/admin/attributes", { headers: manager.headers, ...ok });
        const groupOf = (key: string, list = listed) =>
          list.data.attributes.find((a: { key: string }) => a.key === key).spec_group;
        expect(groupOf("resolution_mp")).toEqual(image);
        expect(groupOf("audio")).toBeNull();

        // A new label and rank on one attribute of the group changes the whole group.
        const renamed = { key: "image", label: { en: "Picture" }, rank: 5 };
        expect((await edit({ spec_group: renamed }, ids.lens!)).status).toBe(200);
        const after = await api.get("/admin/attributes", { headers: manager.headers, ...ok });
        expect(groupOf("lens", after)).toEqual(renamed);
        expect(groupOf("resolution_mp", after)).toEqual(renamed);
        // Only the group changes on the other attribute.
        expect(
          after.data.attributes.find((x: { key: string }) => x.key === "resolution_mp"),
        ).toMatchObject({ label: { en: "Resolution", bn: "রেজোলিউশন" }, unit: "MP" });

        // The same group again, keys in another order: nothing is written or audited.
        const again = await edit(
          { spec_group: { rank: 5, label: { en: "Picture" }, key: "image" } },
          ids.lens!,
        );
        expect(again.status).toBe(200);

        // A failed audit write undoes the change on this attribute and on the rest of its group.
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const spy = jest
          .spyOn(audit, "createAuditEntries")
          .mockRejectedValueOnce(new Error("db down"));
        const failed = await edit(
          { spec_group: { key: "image", label: { en: "Photo", bn: "ফটো" }, rank: 7 } },
          ids.lens!,
        );
        spy.mockRestore();
        expect(failed.status).toBeGreaterThanOrEqual(400);
        expect((await service.retrieveAttribute(ids.lens!)).spec_group).toEqual(renamed);
        expect((await service.retrieveAttribute(ids.resolution_mp!)).spec_group).toEqual(renamed);

        // null clears this attribute's group only.
        const cleared = await edit({ spec_group: null }, ids.lens!);
        expect(cleared.status).toBe(200);
        expect(cleared.data.attribute.spec_group).toBeNull();
        expect((await service.retrieveAttribute(ids.resolution_mp!)).spec_group).toEqual(renamed);

        // Validation: slug key (≤ 40), plain-text labels (≤ 60), integer rank 0-999.
        for (const bad of [
          { ...image, key: "Image" },
          { ...image, key: "image group" },
          { ...image, key: "a".repeat(41) },
          { ...image, key: "" },
          { ...image, label: { en: "" } },
          { ...image, label: { en: "x".repeat(61) } },
          { ...image, label: { en: "<b>Image</b>" } },
          { ...image, label: { en: "Image", bn: "ছবি\u0007" } },
          { ...image, label: { en: "Image", fr: "Image" } },
          { ...image, rank: -1 },
          { ...image, rank: 1000 },
          { ...image, rank: 1.5 },
          { ...image, rank: "10" },
          { key: "image", label: { en: "Image" } },
          { ...image, extra: true },
        ]) {
          expect((await edit({ spec_group: bad }, ids.audio!)).status).toBe(400);
        }
        expect((await service.retrieveAttribute(ids.audio!)).spec_group).toBeNull();

        // One audit entry per attribute changed; the group key is logged as `group`.
        const lens = await audit.listAuditEntries(
          { entity_id: ids.lens!, action: "attribute.update" },
          { order: { created_at: "ASC" } },
        );
        expect(lens.map((e) => e.after)).toEqual([
          { attribute: "lens", spec_group: { group: "image", label: image.label, rank: 10 } },
          { attribute: "lens", spec_group: { group: "image", label: { en: "Picture" }, rank: 5 } },
          { attribute: "lens", spec_group: null },
        ]);
        const res = await audit.listAuditEntries(
          { entity_id: ids.resolution_mp!, action: "attribute.update" },
          { order: { created_at: "ASC" } },
        );
        expect(res).toHaveLength(2);
        expect(res[1]).toMatchObject({
          actor_user_id: manager.user.id,
          before: { attribute: "resolution_mp", spec_group: { group: "image", rank: 10 } },
          after: { attribute: "resolution_mp", spec_group: { group: "image", rank: 5 } },
        });
      });
    });
  },
});
