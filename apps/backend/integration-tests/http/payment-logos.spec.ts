import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedSettings } from "../../src/lib/settings/seed-settings";
import { paymentRules } from "../../src/lib/settings/schemas";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const client = loadAllClients()[0]!;
const MEDIA = "https://media.example.test";

/** A PNG header with its size (IHDR), enough for the byte checks. */
function png(width: number, height: number): Buffer {
  const b = Buffer.alloc(80, 7);
  Buffer.from("\x89PNG\r\n\x1a\n", "latin1").copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

medusaIntegrationTestRunner({
  env: { S3_FILE_URL: MEDIA },
  testSuite: ({ api, getContainer }) => {
    describe("payment method logos (issue 1115)", () => {
      const opts = (headers: object) => ({ headers, validateStatus: () => true });
      const body = (over: object = {}) => ({
        code: "bkash",
        filename: "bkash.png",
        content: png(120, 120).toString("base64"),
        ...over,
      });

      beforeEach(async () => {
        await seedRoles(getContainer());
        await seedSettings(getContainer(), client);
      });

      it("RBAC: upload needs settings.edit (no media.edit needed); others 403, anonymous 401", async () => {
        const manager = await staffUser(getContainer(), "manager"); // media.edit, no settings.edit
        const warehouse = await staffUser(getContainer(), "warehouse_stock");
        const developer = await staffUser(getContainer(), "developer"); // settings.edit only
        for (const who of [manager, warehouse]) {
          expect(
            (await api.post("/admin/settings/payments/logo", body(), opts(who.headers))).status,
          ).toBe(403);
        }
        expect((await api.post("/admin/settings/payments/logo", body(), opts({}))).status).toBe(
          401,
        );
        expect(
          (await api.post("/admin/settings/payments/logo", body(), opts(developer.headers))).status,
        ).toBe(201);
      });

      it("upload: PNG/WebP/JPEG by its bytes, ≤ 2 MB, size from the file, audited with the method", async () => {
        const owner = await staffUser(getContainer(), "owner");
        const res = await api.post("/admin/settings/payments/logo", body(), opts(owner.headers));
        expect(res.status).toBe(201);
        expect(res.data).toMatchObject({ width: 120, height: 120 });
        const [entry] = await getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "media.upload" }, { order: { created_at: "DESC" } });
        expect(entry).toMatchObject({
          actor_user_id: owner.user.id,
          after: { purpose: "payments.logo", method: "bkash", mime_type: "image/png" },
        });
        const refused = async (over: object) =>
          (await api.post("/admin/settings/payments/logo", body(over), opts(owner.headers))).status;
        expect(
          await refused({
            content: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString("base64"),
          }),
        ).toBe(400);
        expect(await refused({ content: png(5000, 10).toString("base64") })).toBe(400);
        expect(
          await refused({
            content: Buffer.concat([png(10, 10), Buffer.alloc(2 * 1024 * 1024)]).toString("base64"),
          }),
        ).toBe(400);
        expect(await refused({ code: "paypal" })).toBe(400);
        expect(await refused({ extra: 1 })).toBe(400);
      });

      it("saving Admin → Payments: a logo only from this shop's media host; kept with the method", async () => {
        const owner = await staffUser(getContainer(), "owner");
        const methods = paymentRules(null);
        const withLogo = (url: string) => ({
          methods: methods.map((m) =>
            m.code === "cod" ? { ...m, logo: { url, width: 120, height: 120 } } : m,
          ),
        });
        const foreign = await api.post(
          "/admin/settings/payments",
          { value: withLogo("https://evil.example.test/cod.png") },
          opts(owner.headers),
        );
        expect(foreign.status).toBe(400);
        expect(foreign.data.message).toMatch(/^methods\.0\.logo: only photos uploaded/);

        // The media host answers the save check (HEAD) as a small PNG.
        const realFetch = global.fetch;
        const spy = jest.spyOn(global, "fetch").mockImplementation(async (input, init) => {
          const url = typeof input === "string" ? input : input.toString();
          if (!url.startsWith(`${MEDIA}/`)) return realFetch(input, init);
          return new Response(null, {
            status: 200,
            headers: { "content-type": "image/png", "content-length": "4000" },
          });
        });
        try {
          const ok = await api.post(
            "/admin/settings/payments",
            { value: withLogo(`${MEDIA}/cod.png`) },
            opts(owner.headers),
          );
          expect(ok.status).toBe(200);
          const saved = (await api.get("/admin/settings/payments", opts(owner.headers))).data.value;
          expect(saved.methods.find((m: { code: string }) => m.code === "cod").logo).toEqual({
            url: `${MEDIA}/cod.png`,
            width: 120,
            height: 120,
          });
        } finally {
          spy.mockRestore();
        }
      });
    });
  },
});
