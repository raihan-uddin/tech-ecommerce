import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { INTEGRATIONS_MODULE } from "../../src/modules/integrations";
import type IntegrationsModuleService from "../../src/modules/integrations/service";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

// Sandbox-style test value; no real key is ever used in tests.
const API_KEY = "xkeysib-test-0000000000000000-ABCD";

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("integrations connector store (#432)", () => {
      const call = (method: "get" | "post", path: string, headers: object, body?: object) =>
        method === "get"
          ? api.get(path, { headers, validateStatus: () => true })
          : api.post(path, body, { headers, validateStatus: () => true });

      beforeEach(async () => {
        await seedRoles(getContainer());
      });

      it("saves the key encrypted, masks it everywhere and audits without the value", async () => {
        const container = getContainer();
        const { headers, user } = await staffUser(container, "owner");

        const saved = await call("post", "/admin/integrations/email", headers, {
          enabled: true,
          settings: { provider: "brevo", from_email: "orders@example.test", from_name: "Shop" },
          credentials: { api_key: API_KEY },
        });
        expect(saved.status).toBe(200);
        expect(saved.data.integration).toMatchObject({
          slug: "email",
          enabled: true,
          environment: "sandbox",
          status: "sandbox",
          secrets: { api_key: { set: true, last4: "ABCD" } },
        });

        const list = await call("get", "/admin/integrations", headers);
        const one = await call("get", "/admin/integrations/email", headers);
        for (const res of [saved, list, one]) {
          expect(JSON.stringify(res.data)).not.toContain("0000000000000000");
        }

        // Stored as ciphertext; the server-side reader decrypts it.
        const service = container.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
        const row = await service.getRow("email");
        expect(row!.credentials).toMatch(/^enc:v1:/);
        expect(row!.credentials).not.toContain(API_KEY);
        expect((await service.getConfig("email"))!.credentials.api_key).toBe(API_KEY);

        const [entry] = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "integration.update", entity_id: "email" });
        expect(entry).toMatchObject({ actor_user_id: user.id, actor_role: "owner" });
        expect(entry!.after).toMatchObject({ enabled: true, rotated_fields: ["api_key"] });
        expect(JSON.stringify(entry)).not.toContain("0000000000000000");
      });

      it("keeps the key when other fields change, and clears it with null", async () => {
        const { headers } = await staffUser(getContainer(), "owner");
        await call("post", "/admin/integrations/email", headers, {
          credentials: { api_key: API_KEY },
        });
        const kept = await call("post", "/admin/integrations/email", headers, {
          settings: { from_name: "Shop" },
        });
        expect(kept.data.integration.secrets.api_key.set).toBe(true);
        const cleared = await call("post", "/admin/integrations/email", headers, {
          credentials: { api_key: null },
        });
        expect(cleared.data.integration.secrets.api_key).toEqual({ set: false, last4: null });
        expect(cleared.data.integration.status).toBe("not_connected");
      });

      it("refuses bad input and switching on without a key", async () => {
        const { headers } = await staffUser(getContainer(), "owner");
        const post = (body: object) => call("post", "/admin/integrations/email", headers, body);
        expect((await post({ enabled: true })).status).toBe(400);
        expect((await post({ settings: { from_email: "nope" } })).status).toBe(400);
        expect((await post({ credentials: { password: "x" } })).status).toBe(400);
        expect((await post({ surprise: 1 })).status).toBe(400);
        expect((await call("post", "/admin/integrations/bkash", headers, {})).status).toBe(404);
        // Nothing was half-saved.
        const service = getContainer().resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
        expect(await service.getRow("email")).toBeNull();
      });

      it("enforces integrations.keys.view_status / integrations.keys.edit", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "manager"); // view status only
        const sales = await staffUser(container, "sales_showroom"); // neither
        expect((await call("get", "/admin/integrations", manager.headers)).status).toBe(200);
        expect(
          (await call("post", "/admin/integrations/email", manager.headers, { enabled: false }))
            .status,
        ).toBe(403);
        expect((await call("get", "/admin/integrations", sales.headers)).status).toBe(403);
        expect((await call("get", "/admin/integrations/email", sales.headers)).status).toBe(403);
      });
    });
  },
});
