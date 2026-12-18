import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules } from "@medusajs/framework/utils";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedSettings } from "../../src/lib/settings/seed-settings";
import { seedStore } from "../../src/lib/seed-store";
import { signPreviewToken } from "../../src/lib/theme-preview";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const client = loadAllClients()[0]!;
const STOREFRONT = "https://shop.example.test";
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
  env: { STOREFRONT_URL: STOREFRONT, S3_FILE_URL: MEDIA },
  testSuite: ({ api, getContainer }) => {
    describe("theme preview and logo slots (issues 358, 357)", () => {
      let store: { "x-publishable-api-key": string };
      let owner: Awaited<ReturnType<typeof staffUser>>;
      let defaults: Record<string, unknown>;
      let palettes: { id: string }[];
      const opts = (headers: object) => ({ headers, validateStatus: () => true });
      const audits = (action: string) =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action }, { order: { created_at: "DESC" } });
      const readPreview = (token?: string) =>
        api.get("/store/theme/preview", {
          headers: { ...store, ...(token ? { "x-theme-preview-token": token } : {}) },
          validateStatus: () => true,
        });
      const tokenOf = (url: string) => new URL(url).searchParams.get("token")!;

      let custom = 0;
      const withKeys = async (permissions: string[]) => {
        const rbac = getContainer().resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
        const key = `custom_preview_${++custom}`;
        const role = await rbac.createRoles({
          key,
          name: { en: key, bn: key },
          description: { en: "", bn: "" },
          base_role_key: "support_readonly",
        });
        for (const permission_key of permissions) {
          await rbac.createRolePermissions({ role_id: role.id, permission_key });
        }
        return staffUser(getContainer(), key);
      };

      beforeEach(async () => {
        const container = getContainer();
        const seeded = await seedStore(container, client);
        store = { "x-publishable-api-key": seeded.publishableKey };
        await seedRoles(container);
        await seedSettings(container, client);
        owner = await staffUser(container, "owner");
        const options = (await api.get("/admin/theme/options", opts(owner.headers))).data;
        defaults = options.defaults;
        palettes = options.palettes;
      });

      it("preview: a link for this staff member that reads the saved draft; audited; no draft = 400", async () => {
        // Nothing to preview yet.
        const none = await api.post("/admin/theme/preview", {}, opts(owner.headers));
        expect(none.status).toBe(400);

        const draftValue = { ...defaults, palette: palettes[1]!.id, hero: "c" };
        expect(
          (await api.post("/admin/theme/draft", { value: draftValue }, opts(owner.headers))).status,
        ).toBe(200);
        const res = await api.post("/admin/theme/preview", {}, opts(owner.headers));
        expect(res.status).toBe(200);
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(res.data.url.startsWith(`${STOREFRONT}/api/theme-preview?token=`)).toBe(true);
        const left = Date.parse(res.data.expires_at) - Date.now();
        expect(left).toBeGreaterThan(29 * 60_000);
        expect(left).toBeLessThanOrEqual(30 * 60_000);

        const read = await readPreview(tokenOf(res.data.url));
        expect(read.status).toBe(200);
        expect(read.data).toEqual({ theme: draftValue, expires_at: res.data.expires_at });
        expect(read.headers["cache-control"]).toBe("private, no-store");
        expect(read.headers["x-robots-tag"]).toBe("noindex, nofollow");
        // The live shop is unchanged.
        const live = (await api.get("/store/settings/storefront", { headers: store })).data
          .storefront.theme;
        expect(live).not.toEqual(draftValue);

        const [entry] = await audits("settings.theme.preview");
        expect(entry).toMatchObject({
          actor_user_id: owner.user.id,
          entity_type: "shop_setting",
          entity_id: "theme",
          after: { expires_at: res.data.expires_at },
        });
        // The token is never written to the audit log.
        expect(JSON.stringify(entry)).not.toContain(tokenOf(res.data.url));

        // The draft is read on every use: a newer draft shows, a discarded one is null.
        const newer = { ...draftValue, hero: "b" };
        await api.post("/admin/theme/draft", { value: newer }, opts(owner.headers));
        expect((await readPreview(tokenOf(res.data.url))).data.theme).toEqual(newer);
        await api.delete("/admin/theme/draft", opts(owner.headers));
        expect((await readPreview(tokenOf(res.data.url))).data.theme).toBeNull();
      });

      it("preview tokens: missing, forged, expired or revoked → 401", async () => {
        await api.post("/admin/theme/draft", { value: defaults }, opts(owner.headers));
        const viewer = await withKeys(["theme.view"]);
        const res = await api.post("/admin/theme/preview", {}, opts(viewer.headers));
        expect(res.status).toBe(200);
        const token = tokenOf(res.data.url);
        expect((await readPreview(token)).status).toBe(200);

        expect((await readPreview()).status).toBe(401);
        expect((await readPreview(`${token.slice(0, -2)}AA`)).status).toBe(401);
        expect((await readPreview("not-a-token")).status).toBe(401);
        const expired = signPreviewToken(viewer.user.id, Date.now() - 31 * 60_000).token;
        expect((await readPreview(expired)).status).toBe(401);

        // Access removed: the same token stops working at once.
        const rbac = getContainer().resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
        await rbac.setUserRole(viewer.user.id, "warehouse_stock");
        expect((await readPreview(token)).status).toBe(401);
        // A deleted account too.
        const gone = await withKeys(["theme.view"]);
        const goneToken = tokenOf(
          (await api.post("/admin/theme/preview", {}, opts(gone.headers))).data.url,
        );
        await getContainer().resolve(Modules.USER).deleteUsers([gone.user.id]);
        expect((await readPreview(goneToken)).status).toBe(401);
      });

      it("RBAC: preview needs theme.view or theme.edit; logo upload needs theme.edit", async () => {
        await api.post("/admin/theme/draft", { value: defaults }, opts(owner.headers));
        const none = await withKeys([]);
        const editOnly = await withKeys(["theme.edit"]);
        const warehouse = await staffUser(getContainer(), "warehouse_stock");
        const manager = await staffUser(getContainer(), "manager"); // media.edit, no theme.edit
        const developer = await staffUser(getContainer(), "developer"); // theme.edit, no media.edit
        const anonymous = {};

        expect((await api.post("/admin/theme/preview", {}, opts(none.headers))).status).toBe(403);
        expect((await api.post("/admin/theme/preview", {}, opts(warehouse.headers))).status).toBe(
          403,
        );
        expect((await api.post("/admin/theme/preview", {}, opts(anonymous))).status).toBe(401);
        expect((await api.post("/admin/theme/preview", {}, opts(editOnly.headers))).status).toBe(
          200,
        );

        const body = { filename: "logo.png", content: png(400, 96).toString("base64") };
        for (const who of [none, warehouse, manager]) {
          expect((await api.post("/admin/theme/logo", body, opts(who.headers))).status).toBe(403);
        }
        expect((await api.post("/admin/theme/logo", body, opts(anonymous))).status).toBe(401);
        expect((await api.post("/admin/theme/logo", body, opts(developer.headers))).status).toBe(
          201,
        );
      });

      it("logo upload: PNG/WebP/JPEG by its bytes, ≤ 2 MB; size read from the file; in the library; audited", async () => {
        const res = await api.post(
          "/admin/theme/logo",
          { filename: "Shop logo.png", content: png(400, 96).toString("base64") },
          opts(owner.headers),
        );
        expect(res.status).toBe(201);
        expect(res.data).toMatchObject({ width: 400, height: 96 });
        expect(typeof res.data.url).toBe("string");

        const library = (await api.get("/admin/media?source=upload", opts(owner.headers))).data;
        expect(library.items[0]).toMatchObject({ url: res.data.url, tags: ["logo"] });
        expect((await audits("media.upload"))[0]).toMatchObject({
          actor_user_id: owner.user.id,
          after: { mime_type: "image/png", purpose: "theme.logo" },
        });

        const refused = async (filename: string, bytes: Buffer) =>
          (
            await api.post(
              "/admin/theme/logo",
              { filename, content: bytes.toString("base64") },
              opts(owner.headers),
            )
          ).status;
        // SVG (even named .png), a PDF, a GIF, an oversized side, more than 2 MB.
        expect(
          await refused(
            "logo.png",
            Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'),
          ),
        ).toBe(400);
        expect(await refused("logo.pdf", Buffer.from("%PDF-1.7\n%%EOF"))).toBe(400);
        expect(await refused("logo.gif", Buffer.from("GIF89a\x01\x00\x01\x00", "latin1"))).toBe(
          400,
        );
        expect(await refused("huge.png", png(5000, 100))).toBe(400);
        const big = Buffer.concat([png(400, 96), Buffer.alloc(2 * 1024 * 1024)]);
        expect(await refused("big.png", big)).toBe(400);
        // Extra fields are refused.
        expect(
          (
            await api.post(
              "/admin/theme/logo",
              { filename: "a.png", content: png(1, 1).toString("base64"), slot: "dark" },
              opts(owner.headers),
            )
          ).status,
        ).toBe(400);
      });

      it("logos in the theme: only this shop's media host, checked on draft, publish and the direct save", async () => {
        const foreign = {
          ...defaults,
          logos: { dark: { url: "https://evil.example.test/x.png", width: 200, height: 48 } },
        };
        const draft = await api.post("/admin/theme/draft", { value: foreign }, opts(owner.headers));
        expect(draft.status).toBe(400);
        expect(draft.data.message).toMatch(/^logos\.dark: only photos uploaded/);
        const direct = await api.post(
          "/admin/settings/theme",
          { value: foreign },
          opts(owner.headers),
        );
        expect(direct.status).toBe(400);
        const publish = await api.post(
          "/admin/theme/publish",
          { value: foreign, note: "logo" },
          opts(owner.headers),
        );
        expect(publish.status).toBe(400);
        // Shape: https only, sizes in range, known slots only.
        for (const logos of [
          { dark: { url: `http://media.example.test/x.png`, width: 200, height: 48 } },
          { dark: { url: `${MEDIA}/x.png`, width: 0, height: 48 } },
          { icon: { url: `${MEDIA}/x.png`, width: 48, height: 48 } },
        ]) {
          expect(
            (
              await api.post(
                "/admin/theme/draft",
                { value: { ...defaults, logos } },
                opts(owner.headers),
              )
            ).status,
          ).toBe(400);
        }
      });
    });
  },
});
