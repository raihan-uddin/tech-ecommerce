import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { MATRIX } from "../../src/lib/rbac/matrix";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const NAME = { en: "Shift lead", bn: "শিফট লিড" };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("the shop's own roles (#287)", () => {
      let rbac: StaffRbacModuleService;
      let owner: Awaited<ReturnType<typeof staffUser>>;
      let copies = 0;

      beforeEach(async () => {
        copies = 0;
        const container = getContainer();
        rbac = container.resolve(STAFF_RBAC_MODULE);
        await seedRoles(container);
        owner = await staffUser(container, "owner");
      });
      afterEach(() => jest.restoreAllMocks());

      const as = (headers: object) => {
        const opts = { headers, validateStatus: () => true };
        return {
          get: (path: string) => api.get(path, opts),
          post: (path: string, body: object = {}) => api.post(path, body, opts),
          del: (path: string) => api.delete(path, opts),
        };
      };
      const boss = () => as(owner.headers);
      const copy = async (key: string) => {
        // Every role has its own name: NAME for a test's first copy, then "Shift lead 2" …
        const n = ++copies > 1 ? ` ${copies}` : "";
        const name = { en: `${NAME.en}${n}`, bn: `${NAME.bn}${n}` };
        const res = await boss().post(`/admin/roles/${key}/duplicate`, { name });
        expect(res.status).toBe(201);
        return res.data as {
          role: { key: string; permissions: string[]; base_role_key: string };
          left_out: string[];
        };
      };
      const stored = async (key: string) => {
        const [role] = await rbac.listRoles({ key }, { relations: ["permissions"] });
        return (
          role && { ...role, permissions: role.permissions.map((p) => p.permission_key).sort() }
        );
      };
      const audit = async (action: string) =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action });
      const sorted = (keys: string[]) => [...keys].sort();

      it("a copy has the same permissions, its own names, and can be changed; it counts at once", async () => {
        const { role, left_out } = await copy("order_manager");
        expect(left_out).toEqual([]);
        expect(role).toMatchObject({
          key: expect.stringMatching(/^custom_[0-9a-f]{10}$/),
          name: NAME,
          description: {
            en: "Made by the shop, based on the Order manager role.",
            bn: `দোকানের তৈরি, ${MATRIX.roles.order_manager!.name.bn} রোলের ভিত্তিতে।`,
          },
          is_default: false,
          base_role_key: "order_manager",
          permissions: sorted(MATRIX.roles.order_manager!.permissions),
        });
        expect((await boss().get("/admin/roles")).data.roles).toContainEqual(role);

        const person = await staffUser(getContainer());
        expect(
          (await boss().post(`/admin/users/${person.user.id}/role`, { role: role.key })).status,
        ).toBe(200);
        expect((await as(person.headers).get("/admin/orders")).status).toBe(200);
        expect((await as(person.headers).get("/admin/audit")).status).toBe(403);

        const saved = await boss().post(`/admin/roles/${role.key}/permissions`, {
          permissions: ["audit.view", "audit.view"],
        });
        expect(saved.status).toBe(200);
        expect(saved.data.role.permissions).toEqual(["audit.view"]);
        expect((await as(person.headers).get("/admin/orders")).status).toBe(403);
        expect((await as(person.headers).get("/admin/audit")).status).toBe(200);

        // A copy of the copy goes back to the same default role.
        expect((await copy(role.key)).role.base_role_key).toBe("order_manager");
        // The seed (each deploy) leaves own roles alone.
        await seedRoles(getContainer());
        expect((await stored(role.key))!.permissions).toEqual(["audit.view"]);
      });

      it("keys only a default role may have: left out of a copy, refused in the list", async () => {
        const { role, left_out } = await copy("accounts");
        const denied = MATRIX.custom_role_denied;
        expect(sorted(denied)).toEqual([
          "audit.export",
          "builder.edit",
          "cost.edit",
          "customers.export",
          "refunds.create",
          "staff.invite_limited",
          "staff.manage",
        ]);
        expect((await copy("manager")).left_out).toEqual([
          "customers.export",
          "staff.invite_limited",
        ]);
        expect(left_out).toEqual(
          sorted(MATRIX.roles.accounts!.permissions.filter((k) => denied.includes(k))),
        );
        expect(left_out.length).toBeGreaterThan(0);
        expect(role.permissions.filter((k) => denied.includes(k))).toEqual([]);

        const path = `/admin/roles/${role.key}/permissions`;
        for (const key of [...denied, "nope.nope", ""]) {
          const res = await boss().post(path, { permissions: ["orders.view", key] });
          expect([key, res.status]).toEqual([key, 400]);
        }
        for (const body of [{}, { permissions: "orders.view" }, { permissions: [], extra: 1 }]) {
          expect((await boss().post(path, body)).status).toBe(400);
        }
        expect((await stored(role.key))!.permissions).toEqual(role.permissions);
        expect(await audit("role.permissions")).toEqual([]);
      });

      it("default roles cannot be changed or deleted; Owner and Developer cannot be copied", async () => {
        const before = await stored("manager");
        expect((await boss().del("/admin/roles/manager")).status).toBe(400);
        expect(
          (await boss().post("/admin/roles/manager/permissions", { permissions: [] })).status,
        ).toBe(400);
        expect(await stored("manager")).toEqual(before);
        for (const key of ["owner", "developer"]) {
          const res = await boss().post(`/admin/roles/${key}/duplicate`, { name: NAME });
          expect([key, res.status]).toEqual([key, 400]);
        }
        for (const name of [
          { en: "Lead" },
          { en: " ", bn: "লিড" },
          { en: "x".repeat(61), bn: "ক" },
        ]) {
          expect((await boss().post("/admin/roles/manager/duplicate", { name })).status).toBe(400);
        }
        for (const [path, body] of [
          ["/admin/roles/nope/duplicate", { name: NAME }],
          ["/admin/roles/nope/permissions", { permissions: [] }],
          ["/admin/roles/nope/reset", {}],
        ] as const) {
          expect([path, (await boss().post(path, body)).status]).toEqual([path, 404]);
        }
        expect((await boss().del("/admin/roles/nope")).status).toBe(404);
        expect((await rbac.listRoles({ is_default: false })).length).toBe(0);
      });

      it("reset puts a default role back to the matrix; an own role has no default", async () => {
        const role = (await stored("writer"))!;
        await rbac.setRolePermissions(role.id, ["orders.view", "content.view"]);
        await rbac.updateRoles({ id: role.id, name: { en: "Other", bn: "অন্য" } });
        const res = await boss().post("/admin/roles/writer/reset");
        expect(res.status).toBe(200);
        expect(res.data.role).toMatchObject({
          key: "writer",
          name: MATRIX.roles.writer!.name,
          permissions: sorted(MATRIX.roles.writer!.permissions),
        });
        expect((await stored("writer"))!.permissions).toEqual(
          sorted(MATRIX.roles.writer!.permissions),
        );
        const { role: own } = await copy("writer");
        expect((await boss().post(`/admin/roles/${own.key}/reset`)).status).toBe(400);
      });

      it("a role in use, or on a waiting invite, is not deleted; a free one is", async () => {
        const { role } = await copy("order_manager");
        const path = `/admin/roles/${role.key}`;
        const person = await staffUser(getContainer(), role.key);
        const used = await boss().del(path);
        expect(used.status).toBe(400);
        expect(used.data.message).toBe(
          "Someone still has this role. Give them another role first.",
        );
        await rbac.setUserRole(person.user.id, "writer");

        const invite = await boss().post("/admin/staff/invites", {
          email: "waiting@example.test",
          role: role.key,
        });
        expect(invite.status).toBe(201);
        const waiting = await boss().del(path);
        expect(waiting.status).toBe(400);
        expect(waiting.data.message).toBe(
          "An invite with this role is still waiting. Cancel the invite first.",
        );
        expect((await boss().del(`/admin/invites/${invite.data.invite.id}`)).status).toBe(200);

        expect((await boss().del(path)).data).toEqual({
          id: role.key,
          object: "role",
          deleted: true,
        });
        expect(await stored(role.key)).toBeUndefined();
        expect(
          (await boss().post(`/admin/users/${person.user.id}/role`, { role: role.key })).status,
        ).toBe(400);
      });

      it("a copy of a Sales or Warehouse role keeps the location", async () => {
        const container = getContainer();
        const location = await container
          .resolve(Modules.STOCK_LOCATION)
          .createStockLocations({ name: "Showroom" });
        const { role } = await copy("sales_showroom");
        const { role: again } = await copy(role.key);
        for (const key of [role.key, again.key]) {
          const invite = { email: `${key}@example.test`, role: key };
          expect((await boss().post("/admin/staff/invites", invite)).status).toBe(400);
          expect(
            (await boss().post("/admin/staff/invites", { ...invite, location_id: location.id }))
              .status,
          ).toBe(201);
        }
        // A role change between the two kinds keeps the person's location.
        const person = await staffUser(container);
        await rbac.setUserRole(person.user.id, "sales_showroom", location.id);
        const changed = await boss().post(`/admin/users/${person.user.id}/role`, {
          role: role.key,
        });
        expect(changed.status).toBe(200);
        expect(await rbac.getAccess(person.user.id)).toMatchObject({
          role: role.key,
          location_id: location.id,
        });
        // Other copies have none.
        const { role: writer } = await copy("writer");
        expect(
          (
            await boss().post(`/admin/users/${person.user.id}/role`, {
              role: writer.key,
              location_id: location.id,
            })
          ).status,
        ).toBe(400);
      });

      it("without prices.edit: no price in any product write and no import, but a title can change", async () => {
        const container = getContainer();
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Camera",
                options: [{ title: "Default", values: ["Default"] }],
                variants: [
                  {
                    title: "Default",
                    options: { Default: "Default" },
                    prices: [{ currency_code: "bdt", amount: 5000 }],
                  },
                ],
              },
            ],
          },
        });
        const product = result[0]!;
        const variant = product.variants[0]!;
        const { role } = await copy("manager");
        const path = `/admin/roles/${role.key}/permissions`;
        const without = role.permissions.filter((k) => k !== "prices.edit");
        expect((await boss().post(path, { permissions: without })).status).toBe(200);
        const who = as((await staffUser(container, role.key)).headers);

        const prices = [{ currency_code: "bdt", amount: 1 }];
        const base = `/admin/products/${product.id}`;
        const added = { title: "B", options: { Default: "Default" }, prices };
        for (const [url, body] of [
          [base, { variants: [{ id: variant.id, prices }] }],
          [`${base}/variants/${variant.id}`, { prices }],
          [`${base}/variants/${variant.id}`, { prices: [] }],
          [`${base}/variants`, added],
          [`${base}/variants/batch`, { update: [{ id: variant.id, prices }] }],
          ["/admin/products", { title: "New", variants: [added] }],
          ["/admin/products/batch", { update: [{ id: product.id, variants: [{ prices }] }] }],
          ["/admin/products/import", {}],
          ["/admin/products/import/tx/confirm", {}],
          ["/admin/products/imports", {}],
          ["/admin/products/imports/tx/confirm", {}],
        ] as const) {
          expect([url, (await who.post(url, body)).status]).toEqual([url, 403]);
        }
        for (const [url, body] of [
          [base, { title: "Camera 2", status: "published" }],
          [`${base}/variants/${variant.id}`, { title: "Black" }],
        ] as const) {
          expect([url, (await who.post(url, body)).status]).toEqual([url, 200]);
        }
        const read = await boss().get(`${base}?fields=title,*variants.prices`);
        expect(read.data.product).toMatchObject({
          title: "Camera 2",
          variants: [{ prices: [{ amount: 5000 }] }],
        });
        // With the permission the same write goes through.
        await boss().post(path, { permissions: role.permissions });
        expect((await who.post(`${base}/variants/${variant.id}`, { prices })).status).toBe(200);
      });

      it("whoever may change something may view it: refused otherwise", async () => {
        const { role } = await copy("writer");
        const path = `/admin/roles/${role.key}/permissions`;
        for (const [key, needs] of Object.entries(MATRIX.needs)) {
          const refused = await boss().post(path, { permissions: [key] });
          expect([key, refused.status, refused.data.message]).toEqual([
            key,
            400,
            "A “View” permission is missing. Switch on “View” as well for everything this role may create or change, then save again.",
          ]);
          const saved = await boss().post(path, { permissions: [key, ...needs] });
          expect([key, saved.status]).toEqual([key, 200]);
        }
      });

      it("a name: not one another role has, and something to read", async () => {
        await copy("writer");
        const hidden = String.fromCodePoint(0x200b);
        const override = String.fromCodePoint(0x202e);
        const joiner = String.fromCodePoint(0x200d);
        const send = (en: string, bn: string) =>
          boss().post("/admin/roles/writer/duplicate", { name: { en, bn } });
        for (const [en, bn] of [
          ["shift LEAD", "নতুন"],
          [" Owner ", "নতুন"],
          [`Man${hidden}ager`, "নতুন"],
          ["New", MATRIX.roles.manager!.name.bn],
        ] as const) {
          const res = await send(en, bn);
          expect([en, res.status, res.data.message]).toEqual([
            en,
            400,
            "Another role already has this name, in English or Bangla. Choose a different name.",
          ]);
        }
        for (const en of [hidden, joiner, `${hidden} ${joiner}`, `New${override}`, "New\u0007"]) {
          const res = await send(en, "নতুন");
          expect([res.status, res.data.message]).toEqual([
            400,
            "This name has characters that cannot be used. Type it yourself with ordinary letters or numbers instead of pasting it.",
          ]);
        }
        const joined = `র${joiner}্যাপিড টিম`;
        const made = await send("Rapid team", joined);
        expect([made.status, made.data.role?.name.bn]).toEqual([201, joined]);
      });

      it("a later release: a key own roles may no longer have is removed and logged, an unknown one stays but gives nothing", async () => {
        const container = getContainer();
        const { role } = await copy("order_manager");
        const { id } = (await stored(role.key))!;
        const person = as((await staffUser(container, role.key)).headers);
        const newer = "orders.newer_release";
        await rbac.setRolePermissions(id, [
          "orders.view",
          "customers.export",
          "builder.edit",
          newer,
        ]);
        // None of the three counts, also before the seed ran.
        expect((await person.post("/admin/orders/export")).status).toBe(403);
        const rules = await person.post("/admin/settings/builder", {});
        expect([rules.status, rules.data.required]).toEqual([403, ["builder.edit"]]);
        const shown = async () =>
          (await boss().get("/admin/roles")).data.roles.find(
            (r: { key: string }) => r.key === role.key,
          ).permissions;
        expect(await shown()).toEqual(["orders.view"]);

        await seedRoles(container);
        await seedRoles(container);
        expect((await stored(role.key))!.permissions).toEqual([newer, "orders.view"]);
        const entries = await audit("role.permissions");
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({
          actor_user_id: null,
          entity_id: role.key,
          before: { permissions: ["builder.edit", "customers.export", newer, "orders.view"] },
          after: { permissions: [newer, "orders.view"] },
        });

        // Saving what the screen shows drops it.
        const path = `/admin/roles/${role.key}/permissions`;
        expect((await boss().post(path, { permissions: await shown() })).status).toBe(200);
        expect((await stored(role.key))!.permissions).toEqual(["orders.view"]);
      });

      it("Brevo, which sends staff invites and password resets, stays closed to an own role with every key it can have", async () => {
        const { role } = await copy("manager");
        const every = MATRIX.keys.filter((k) => !MATRIX.custom_role_denied.includes(k));
        const saved = await boss().post(`/admin/roles/${role.key}/permissions`, {
          permissions: every,
        });
        expect(saved.status).toBe(200);
        const who = as((await staffUser(getContainer(), role.key)).headers);
        const values = {
          provider: "brevo",
          mode: "sandbox",
          api_key: ["test", "brevo", "287"].join("-"),
          from_email: "shop@example.test",
          from_name: "Shop",
        };
        const answers = [
          await who.post("/admin/integrations/email", { values }),
          await who.post("/admin/integrations/email/test"),
          await who.del("/admin/integrations/email/secrets/api_key"),
        ];
        expect(answers.map((a) => [a.status, a.data.required])).toEqual([
          [403, ["staff.manage"]],
          [403, ["staff.manage"]],
          [403, ["staff.manage"]],
        ]);
        // The same values from the Owner are fine: it was the role, not the request.
        expect((await boss().post("/admin/integrations/email", { values })).status).toBe(200);
        // A connector without that rule is open to this role: the permission itself is there.
        expect((await who.post("/admin/integrations/ga4", { values: {} })).status).not.toBe(403);
      });

      it("only the Owner: every other role is refused; a Manager cannot give an own role", async () => {
        const container = getContainer();
        const { role } = await copy("sales_showroom");
        for (const key of [...Object.keys(MATRIX.roles).filter((r) => r !== "owner"), role.key]) {
          const who = as((await staffUser(container, key)).headers);
          const answers = [
            await who.post("/admin/roles/writer/duplicate", { name: NAME }),
            await who.post(`/admin/roles/${role.key}/permissions`, { permissions: [] }),
            await who.post("/admin/roles/writer/reset"),
            await who.del(`/admin/roles/${role.key}`),
          ];
          expect([key, answers.map((a) => a.status)]).toEqual([key, [403, 403, 403, 403]]);
        }
        const manager = as((await staffUser(container, "manager")).headers);
        const person = await staffUser(container);
        expect(
          (await manager.post(`/admin/users/${person.user.id}/role`, { role: role.key })).status,
        ).toBe(403);
        expect(
          (await manager.post("/admin/staff/invites", { email: "a@example.test", role: role.key }))
            .status,
        ).toBe(403);
      });

      it("each change is in the activity log with the old and new lists", async () => {
        const { role } = await copy("writer");
        await boss().post(`/admin/roles/${role.key}/permissions`, { permissions: ["orders.view"] });
        await boss().post("/admin/roles/writer/reset");
        await boss().del(`/admin/roles/${role.key}`);
        const writer = sorted(MATRIX.roles.writer!.permissions);
        const actor = { actor_user_id: owner.user.id, actor_role: "owner", entity_type: "role" };
        for (const [action, entry] of [
          [
            "role.duplicate",
            {
              entity_id: role.key,
              before: { copied_from: "writer" },
              after: { name: NAME, permissions: writer },
            },
          ],
          [
            "role.permissions",
            {
              entity_id: role.key,
              before: { permissions: writer },
              after: { permissions: ["orders.view"] },
            },
          ],
          [
            "role.reset",
            {
              entity_id: "writer",
              before: { permissions: writer },
              after: { permissions: writer },
            },
          ],
          [
            "role.delete",
            { entity_id: role.key, before: { name: NAME, permissions: ["orders.view"] } },
          ],
        ] as const) {
          const entries = await audit(action);
          expect(entries).toHaveLength(1);
          expect(entries[0]).toMatchObject({ ...actor, ...entry });
        }
      });

      it("nothing changes when the activity log cannot be written", async () => {
        const container = getContainer();
        const { role } = await copy("writer");
        const writer = (await stored("writer"))!;
        await rbac.setRolePermissions(writer.id, ["orders.view"]);
        const count = (await rbac.listRoles({})).length;
        const log = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        jest.spyOn(log, "createAuditEntries").mockRejectedValue(new Error("db down"));
        const answers = [
          await boss().post("/admin/roles/writer/duplicate", { name: { en: "New", bn: "নতুন" } }),
          await boss().post(`/admin/roles/${role.key}/permissions`, { permissions: [] }),
          await boss().post("/admin/roles/writer/reset"),
          await boss().del(`/admin/roles/${role.key}`),
        ];
        expect(answers.map((a) => a.status)).toEqual([500, 500, 500, 500]);
        expect((await rbac.listRoles({})).length).toBe(count);
        expect((await stored(role.key))!.permissions).toEqual(role.permissions);
        expect((await stored("writer"))!.permissions).toEqual(["orders.view"]);
      });
    });
  },
});
