import { Modules } from "@medusajs/framework/utils";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { INTEGRATIONS_MODULE } from "../../src/modules/integrations";
import type IntegrationsModuleService from "../../src/modules/integrations/service";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

// Obviously fake test value (no provider prefix); no real key is ever used in tests.
const API_KEY = "test-api-key-0000000000000000-ABCD";
const VALUES = {
  provider: "brevo",
  mode: "sandbox",
  api_key: API_KEY,
  from_email: "orders@example.test",
  from_name: "Shop",
};

type Field = { key: string; value: string | null };
const field = (data: { integration: { fields: Field[] } }, key: string) =>
  data.integration.fields.find((f) => f.key === key)!.value;

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("integrations connector store (#432)", () => {
      const call = (
        method: "get" | "post" | "delete",
        path: string,
        headers: object,
        body?: object,
      ) =>
        method !== "post"
          ? api[method](path, { headers, validateStatus: () => true })
          : api.post(path, body, { headers, validateStatus: () => true });

      beforeEach(async () => {
        await seedRoles(getContainer());
      });

      it("saves the key encrypted, masks it everywhere and audits without the value", async () => {
        const container = getContainer();
        const { headers, user } = await staffUser(container, "owner");

        const saved = await call("post", "/admin/integrations/email", headers, { values: VALUES });
        expect(saved.status).toBe(200);
        expect(saved.data.integration).toMatchObject({ slug: "email", configured: true });
        expect(field(saved.data, "api_key")).toBe("••••ABCD");

        const list = await call("get", "/admin/integrations", headers);
        expect(list.data.integrations).toEqual([
          expect.objectContaining({ slug: "email", name: expect.any(String), configured: true }),
          // Search metrics (issue 587): read-only Search Console key and Bing, both empty.
          expect.objectContaining({ slug: "search_console", configured: false }),
          expect.objectContaining({ slug: "bing_webmaster", configured: false }),
          // Cloudflare Access staff sync (owner, 18 Dec): off until the token is saved.
          expect.objectContaining({
            slug: "cloudflare_access",
            category: "security",
            configured: false,
          }),
          expect.objectContaining({ slug: "ga4", configured: false }),
          // Meta Pixel and Conversions API (issue 558): off until a pixel id is saved.
          expect.objectContaining({ slug: "meta", category: "analytics", configured: false }),
          // Payment gateways ship switched off and without keys.
          expect.objectContaining({ slug: "sslcommerz", category: "payments", configured: false }),
          expect.objectContaining({ slug: "bkash", category: "payments", configured: false }),
          expect.objectContaining({ slug: "nagad", category: "payments", configured: false }),
          expect.objectContaining({ slug: "pathao", configured: false }),
          expect.objectContaining({ slug: "steadfast", configured: false }),
          expect.objectContaining({ slug: "redx", category: "couriers", configured: false }),
          expect.objectContaining({ slug: "ecourier", category: "couriers", configured: false }),
        ]);
        const one = await call("get", "/admin/integrations/email", headers);
        for (const res of [saved, list, one]) {
          expect(JSON.stringify(res.data)).not.toContain("0000000000000000");
        }

        // Stored as ciphertext; the server-side reader decrypts it.
        const service = container.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
        const row = await service.getRow("email");
        expect(row!.credentials!.api_key).toMatch(/^enc:v1:/);
        expect(JSON.stringify(row)).not.toContain(API_KEY);
        expect((await service.getConfig("email"))!.values.api_key).toBe(API_KEY);

        // Exactly one audit entry: ours (names only). The core-write middleware skips this route.
        await new Promise((r) => setTimeout(r, 500)); // core-write entries are written after the response
        const entries = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({});
        const ours = entries.filter((e) => JSON.stringify(e).includes("integration"));
        expect(ours).toHaveLength(1);
        const entry = ours[0];
        expect(entry).toMatchObject({ action: "integration.update", entity_id: "email" });
        expect(entry).toMatchObject({ actor_user_id: user.id, actor_role: "owner" });
        expect(entry!.after).toMatchObject({ mode: "sandbox", rotated_fields: ["api_key"] });
        expect(JSON.stringify(entries)).not.toContain("0000000000000000");
        expect(JSON.stringify(entries)).not.toContain("enc:v");
      });

      it("keeps the key when the secret is blank", async () => {
        const { headers } = await staffUser(getContainer(), "owner");
        await call("post", "/admin/integrations/email", headers, { values: VALUES });
        const kept = await call("post", "/admin/integrations/email", headers, {
          values: { api_key: "", from_name: "Shop 2" },
        });
        expect(kept.status).toBe(200);
        expect(field(kept.data, "api_key")).toBe("••••ABCD");
        expect(field(kept.data, "from_name")).toBe("Shop 2");
        const service = getContainer().resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
        expect((await service.getConfig("email"))!.values.api_key).toBe(API_KEY);
      });

      it("clears an emptied field, keeps an omitted one and replaces a changed one", async () => {
        const container = getContainer();
        const { headers } = await staffUser(container, "owner");
        const service = container.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
        const save = (slug: string, values: object) =>
          call("post", `/admin/integrations/${slug}`, headers, { values });

        await save("email", { ...VALUES, reply_to: "help@example.test" });
        const res = await save("email", { reply_to: "", from_name: "Shop 2" });
        expect(res.status).toBe(200);
        expect(field(res.data, "reply_to")).toBeNull();
        const { settings, credentials } = (await service.getRow("email"))!;
        expect(settings).toEqual({
          provider: "brevo",
          mode: "sandbox",
          from_email: "orders@example.test",
          from_name: "Shop 2",
        });
        expect(Object.keys(credentials!)).toEqual(["api_key"]);
        expect((await service.getConfig("email"))!.values.api_key).toBe(API_KEY);

        // The only field of a connector: emptied, it is off.
        expect((await save("ga4", { measurement_id: "G-ABC123XYZ9" })).status).toBe(200);
        const off = await save("ga4", { measurement_id: "" });
        expect(off.data.integration.configured).toBe(false);
        expect((await service.getRow("ga4"))!.settings).toEqual({});
        expect(await service.getConfig("ga4")).toBeNull();
      });

      it("a save that is undone leaves no new setting or key behind", async () => {
        const container = getContainer();
        const { headers } = await staffUser(container, "owner");
        const service = container.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
        const path = "/admin/integrations/pathao";
        const first = { mode: "off", client_secret: "test-secret-one" };
        expect((await call("post", path, headers, { values: first })).status).toBe(200);
        const before = (await service.getRow("pathao"))!;

        const spy = jest
          .spyOn(container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE), "createAuditEntries")
          .mockRejectedValueOnce(new Error("down"));
        const failed = await call("post", path, headers, {
          values: { store_id: "123", password: "test-password-two" },
        });
        spy.mockRestore();
        expect(failed.status).toBeGreaterThanOrEqual(400);
        const after = (await service.getRow("pathao"))!;
        expect(after.settings).toEqual(before.settings);
        expect(after.credentials).toEqual(before.credentials);
      });

      describe("remove a saved key", () => {
        const OTHER_KEY = "test-secret-key-1111111111111111-WXYZ";
        const key = (slug: string, name: string) => `/admin/integrations/${slug}/secrets/${name}`;
        const store = () => getContainer().resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
        const audit = () => getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const removals = () => audit().listAuditEntries({ action: "integration.key_removed" });
        const steadfast = (mode: string) => ({
          values: { mode, api_key: API_KEY, secret_key: OTHER_KEY },
        });

        it("a switched-off courier: the key is gone, the rest stays, audited once by name; a second click changes nothing", async () => {
          const { headers, user } = await staffUser(getContainer(), "owner");
          await call("post", "/admin/integrations/steadfast", headers, steadfast("off"));
          const res = await call("delete", key("steadfast", "api_key"), headers);
          expect(res.status).toBe(200);
          expect(field(res.data, "api_key")).toBeNull();
          expect(res.data.integration.configured).toBe(false);
          const row = (await store().getRow("steadfast"))!;
          expect(Object.keys(row.credentials!)).toEqual(["secret_key"]);
          expect(row.settings).toEqual({ mode: "off" });

          expect((await call("delete", key("steadfast", "api_key"), headers)).status).toBe(200);
          await new Promise((r) => setTimeout(r, 500)); // core-write entries come after the response
          const entries = await removals();
          expect(entries).toHaveLength(1);
          expect(entries[0]).toMatchObject({
            actor_user_id: user.id,
            entity_id: "steadfast",
            after: { removed_field: "api_key" },
          });
          const all = await audit().listAuditEntries({});
          expect(JSON.stringify(all)).not.toMatch(/0000000000000000|enc:v/);
          // The save and the removal: the core-write middleware skips this route.
          expect(all.filter((e) => JSON.stringify(e).includes("steadfast"))).toHaveLength(2);

          // The last key, then a blank box: still nothing saved.
          await call("delete", key("steadfast", "secret_key"), headers);
          expect((await store().getRow("steadfast"))!.credentials).toBeNull();
          await call("post", "/admin/integrations/steadfast", headers, { values: { api_key: "" } });
          expect((await store().getRow("steadfast"))!.credentials).toBeNull();
        });

        it("refuses while the connection needs it; allowed once it is off", async () => {
          const { headers } = await staffUser(getContainer(), "owner");
          await call("post", "/admin/integrations/steadfast", headers, steadfast("live"));
          const live = await call("delete", key("steadfast", "api_key"), headers);
          expect(live.status).toBe(400);
          expect(live.data.message).toMatch(/Switch this connection off/);
          await call("post", "/admin/integrations/bkash", headers, {
            values: { enabled: "on", mode: "sandbox", app_key: API_KEY },
          });
          expect((await call("delete", key("bkash", "app_key"), headers)).status).toBe(400);
          await call("post", "/admin/integrations/email", headers, { values: VALUES });
          const email = await call("delete", key("email", "api_key"), headers);
          expect(email.status).toBe(400);
          expect(email.data.message).toMatch(/in use/);
          expect((await store().getConfig("email"))!.values.api_key).toBe(API_KEY);
          expect((await store().getConfig("steadfast"))!.values.api_key).toBe(API_KEY);
          expect(await removals()).toHaveLength(0);

          await call("post", "/admin/integrations/steadfast", headers, { values: { mode: "off" } });
          expect((await call("delete", key("steadfast", "api_key"), headers)).status).toBe(200);
          await call("post", "/admin/integrations/email", headers, { values: { from_email: "" } });
          expect((await call("delete", key("email", "api_key"), headers)).status).toBe(200);
          expect((await store().getRow("email"))!.credentials).toBeNull();
        });

        it("an optional key goes at once and the connection keeps working", async () => {
          const { headers } = await staffUser(getContainer(), "owner");
          await call("post", "/admin/integrations/meta", headers, {
            values: { pixel_id: "123456789012345", access_token: `test${"x".repeat(60)}` },
          });
          const res = await call("delete", key("meta", "access_token"), headers);
          expect(res.status).toBe(200);
          expect(res.data.integration.configured).toBe(true);
          expect((await store().getConfig("meta"))!.values).toEqual({
            pixel_id: "123456789012345",
          });
        });

        it("undone when the audit entry cannot be written: the key is still there", async () => {
          const { headers } = await staffUser(getContainer(), "owner");
          await call("post", "/admin/integrations/steadfast", headers, steadfast("off"));
          const before = (await store().getRow("steadfast"))!;
          const spy = jest
            .spyOn(audit(), "createAuditEntries")
            .mockRejectedValueOnce(new Error("down"));
          const res = await call("delete", key("steadfast", "api_key"), headers);
          spy.mockRestore();
          expect(res.status).toBeGreaterThanOrEqual(400);
          const after = (await store().getRow("steadfast"))!;
          expect(after.credentials).toEqual(before.credentials);
          expect(after.settings).toEqual(before.settings);
        });

        it("a save running at the same time does not bring the key back", async () => {
          const { headers } = await staffUser(getContainer(), "owner");
          const save = (values: object) =>
            call("post", "/admin/integrations/steadfast", headers, { values });
          await save(steadfast("off").values);
          const done = await Promise.all([
            save({ secret_key: `${OTHER_KEY}-2` }),
            call("delete", key("steadfast", "api_key"), headers),
            save({ secret_key: `${OTHER_KEY}-3` }),
          ]);
          expect(done.map((r) => r.status)).toEqual([200, 200, 200]);
          expect(Object.keys((await store().getRow("steadfast"))!.credentials!)).toEqual([
            "secret_key",
          ]);
        });

        it("needs integrations.keys.edit; unknown names and plain fields are 404", async () => {
          const container = getContainer();
          const owner = await staffUser(container, "owner");
          const manager = await staffUser(container, "manager");
          await call("post", "/admin/integrations/steadfast", owner.headers, steadfast("off"));
          const refused = await call("delete", key("steadfast", "api_key"), manager.headers);
          expect(refused.status).toBe(403);
          expect(refused.data.required).toEqual(["integrations.keys.edit"]);
          for (const path of [
            key("steadfast", "mode"),
            key("steadfast", "nope"),
            key("nope", "api_key"),
          ]) {
            expect((await call("delete", path, owner.headers)).status).toBe(404);
          }
          expect(Object.keys((await store().getRow("steadfast"))!.credentials!)).toHaveLength(2);
        });
      });

      describe("two saves at the same moment", () => {
        const PATH = "/admin/integrations/email";
        const store = () => getContainer().resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);

        it("both are kept: a new key and a changed field", async () => {
          const { headers } = await staffUser(getContainer(), "owner");
          await call("post", PATH, headers, { values: VALUES });
          for (let i = 1; i <= 8; i++) {
            const key = `${API_KEY}-${i}`;
            const res = await Promise.all([
              call("post", PATH, headers, { values: { api_key: key } }),
              call("post", PATH, headers, { values: { from_name: `Shop ${i}` } }),
            ]);
            expect(res.map((r) => r.status)).toEqual([200, 200]);
            expect((await store().getConfig("email"))!.values).toMatchObject({
              api_key: key,
              from_name: `Shop ${i}`,
            });
          }
        });

        it("both are kept when neither was saved before", async () => {
          const { headers } = await staffUser(getContainer(), "owner");
          const { api_key, ...plain } = VALUES;
          const res = await Promise.all([
            call("post", PATH, headers, { values: { api_key } }),
            call("post", PATH, headers, { values: plain }),
          ]);
          expect(res.map((r) => r.status)).toEqual([200, 200]);
          expect(await store().listIntegrationConnectors({ slug: "email" })).toHaveLength(1);
          expect((await store().getConfig("email"))!.values).toEqual(VALUES);
        });

        it("one that is undone does not undo the other", async () => {
          const { headers } = await staffUser(getContainer(), "owner");
          await call("post", PATH, headers, { values: VALUES });
          const spy = jest
            .spyOn(
              getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE),
              "createAuditEntries",
            )
            .mockRejectedValueOnce(new Error("down"));
          const [key, name] = await Promise.all([
            call("post", PATH, headers, { values: { api_key: `${API_KEY}-2` } }),
            call("post", PATH, headers, { values: { from_name: "Shop 2" } }),
          ]);
          spy.mockRestore();
          expect([key.status, name.status].filter((s) => s === 200)).toHaveLength(1);
          expect((await store().getConfig("email"))!.values).toMatchObject({
            api_key: key.status === 200 ? `${API_KEY}-2` : API_KEY,
            from_name: name.status === 200 ? "Shop 2" : "Shop",
          });
        });

        it("409 try again, nothing saved, while the connector stays busy", async () => {
          const { headers } = await staffUser(getContainer(), "owner");
          await call("post", PATH, headers, { values: VALUES });
          const locking = getContainer().resolve(Modules.LOCKING);
          await locking.acquire("integration:email", { ownerId: "test" });
          const res = await call("post", PATH, headers, { values: { from_name: "Late" } });
          await locking.release("integration:email", { ownerId: "test" });
          expect(res.status).toBe(409);
          expect(res.data.message).toMatch(/Try again in a moment/);
          expect((await store().getConfig("email"))!.values.from_name).toBe("Shop");
        });
      });

      it("refuses bad input without saving anything", async () => {
        const { headers } = await staffUser(getContainer(), "owner");
        const post = (body: object) => call("post", "/admin/integrations/email", headers, body);
        expect((await post({ values: { from_email: "nope" } })).status).toBe(400);
        expect((await post({ values: { password: "x" } })).status).toBe(400);
        expect((await post({ values: { mode: 1 } })).status).toBe(400);
        expect((await post({ surprise: 1 })).status).toBe(400);
        expect(
          (await call("post", "/admin/integrations/rocket", headers, { values: {} })).status,
        ).toBe(404);
        const service = getContainer().resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
        expect(await service.getRow("email")).toBeNull();
        expect(await service.getConfig("email")).toBeNull();
      });

      it("enforces integrations.keys.view_status / integrations.keys.edit", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "manager"); // view status only
        const sales = await staffUser(container, "sales_showroom"); // neither
        expect((await call("get", "/admin/integrations", manager.headers)).status).toBe(200);
        expect(
          (await call("post", "/admin/integrations/email", manager.headers, { values: VALUES }))
            .status,
        ).toBe(403);
        expect((await call("get", "/admin/integrations", sales.headers)).status).toBe(403);
        expect((await call("get", "/admin/integrations/email", sales.headers)).status).toBe(403);
      });

      describe("the admin access, email, payment and courier connectors are Owner only", () => {
        /** May change connectors during this support access (issue 291), but not these. */
        const developerWithKeys = () =>
          staffUser(getContainer(), "developer", ["integrations.keys.edit"]);
        const PATH = "/admin/integrations/cloudflare_access";
        const ACCOUNT = "a".repeat(32);
        const denials = () =>
          getContainer()
            .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
            .listAuditEntries({ action: "integration.denied" });
        const row = () =>
          getContainer()
            .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
            .getRow("cloudflare_access");

        it("refuses the Developer on every write, saves nothing and audits it", async () => {
          const { headers, user } = await developerWithKeys();
          const attempts: [string, object][] = [
            [PATH, { values: { account_id: ACCOUNT } }], // save
            [PATH, { values: { account_id: "" } }], // clear
            [PATH, { surprise: 1 }], // refused before the body is checked
            [PATH.replace("_", "%5F"), { values: { account_id: ACCOUNT } }],
            [PATH.replace("integrations", "Integrations"), { values: { account_id: ACCOUNT } }],
          ];
          for (const [path, body] of attempts) {
            const res = await call("post", path, headers, body);
            expect(res.status).toBe(403);
            expect(res.data.required).toEqual(["staff.manage"]);
          }
          expect(await row()).toBeNull();

          const entries = await denials();
          expect(entries).toHaveLength(attempts.length);
          for (const e of entries) {
            expect(e).toMatchObject({
              actor_user_id: user.id,
              actor_role: "developer",
              entity_type: "integration_connector",
              entity_id: "cloudflare_access",
              after: { method: "POST", required: "staff.manage" },
            });
          }
          expect(JSON.stringify(entries)).not.toContain(ACCOUNT);
          // Any route below the connector (for example a connection test) is refused as well.
          expect((await call("post", `${PATH}/test`, headers, {})).status).toBe(403);

          // It stays readable, and says which permission a change needs.
          const seen = await call("get", PATH, headers);
          expect(seen.status).toBe(200);
          expect(seen.data.integration.edit_requires).toBe("staff.manage");
        });

        it("refuses the Developer on the email connector and audits it; the Owner may change it", async () => {
          const container = getContainer();
          const { headers } = await developerWithKeys();
          const owner = await staffUser(container, "owner");
          const path = "/admin/integrations/email";
          expect((await call("post", path, owner.headers, { values: VALUES })).status).toBe(200);
          for (const values of [{ api_key: `${API_KEY}-2` }, { reply_to: "" }]) {
            const res = await call("post", path, headers, { values });
            expect(res.status).toBe(403);
            expect(res.data.required).toEqual(["staff.manage"]);
          }
          const service = container.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
          expect((await service.getConfig("email"))!.values.api_key).toBe(API_KEY);
          const entries = await denials();
          expect(entries).toHaveLength(2);
          for (const e of entries) {
            expect(e).toMatchObject({ actor_role: "developer", entity_id: "email" });
          }
          expect(JSON.stringify(entries)).not.toContain(API_KEY);
        });

        it.each(["sslcommerz", "bkash", "pathao", "steadfast", "redx", "ecourier"])(
          "refuses the Developer on %s and audits it; the Owner may change it",
          async (slug) => {
            const container = getContainer();
            const developer = await developerWithKeys();
            const owner = await staffUser(container, "owner");
            const path = `/admin/integrations/${slug}`;
            const values: Record<string, string> = [
              "pathao",
              "steadfast",
              "redx",
              "ecourier",
            ].includes(slug)
              ? { mode: "off" }
              : { enabled: "off", mode: "sandbox" };
            const refused = await call("post", path, developer.headers, { values });
            expect(refused.status).toBe(403);
            expect(refused.data.required).toEqual(["staff.manage"]);
            const service = container.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
            expect(await service.getRow(slug)).toBeNull();
            const entries = await denials();
            expect(entries).toHaveLength(1);
            expect(entries[0]).toMatchObject({ actor_role: "developer", entity_id: slug });
            expect((await call("post", path, owner.headers, { values })).status).toBe(200);
          },
        );

        it.each([
          ["email", "api_key"],
          ["sslcommerz", "store_password"],
          ["bkash", "app_key"],
          ["cloudflare_access", "api_token"],
          ["pathao", "client_secret"],
          ["steadfast", "api_key"],
        ])("the Developer cannot remove the %s key", async (slug, name) => {
          const { headers } = await developerWithKeys();
          const res = await call("delete", `/admin/integrations/${slug}/secrets/${name}`, headers);
          expect(res.status).toBe(403);
          expect(res.data.required).toEqual(["staff.manage"]);
          expect(await denials()).toHaveLength(1);
        });

        it("accepts a save and a clear from the Owner", async () => {
          const { headers } = await staffUser(getContainer(), "owner");
          // Not fully configured, so nothing is sent to Cloudflare.
          const saved = await call("post", PATH, headers, { values: { account_id: ACCOUNT } });
          expect(saved.status).toBe(200);
          expect(saved.data.access_sync).toBe("not_configured");
          expect(field(saved.data, "account_id")).toBe(ACCOUNT);
          const cleared = await call("post", PATH, headers, { values: { account_id: "" } });
          expect(cleared.status).toBe(200);
          expect(await denials()).toHaveLength(0);
        });

        it("the Developer changes no connector at all without that extra", async () => {
          const { headers } = await staffUser(getContainer(), "developer");
          for (const slug of ["ga4", "email", "bkash", "cloudflare_access"]) {
            const path = `/admin/integrations/${slug}`;
            const save = await call("post", path, headers, { values: {} });
            expect([slug, save.status]).toEqual([slug, 403]);
            expect(save.data.required).toEqual(["integrations.keys.edit"]);
            expect((await call("delete", `${path}/secrets/api_key`, headers)).status).toBe(403);
            expect((await call("get", path, headers)).status).toBe(200);
          }
        });

        it("leaves the other connectors open to the Developer with the extra", async () => {
          const { headers } = await developerWithKeys();
          const ga4 = await call("post", "/admin/integrations/ga4", headers, {
            values: { measurement_id: "G-ABC123XYZ9" },
          });
          expect(ga4.status).toBe(200);
          expect(ga4.data.integration.edit_requires).toBeNull();
          expect(await denials()).toHaveLength(0);
        });
      });
    });
  },
});
