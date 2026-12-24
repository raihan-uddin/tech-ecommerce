import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules } from "@medusajs/framework/utils";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedSettings } from "../../src/lib/settings/seed-settings";
import { seedStore } from "../../src/lib/seed-store";
import { staffClock } from "../../src/lib/staff/login-settings";
import { previewKey, signPreviewToken } from "../../src/lib/theme-preview";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { loadAllClients } from "../helpers/clients";
import { staffHeaders, staffUser } from "../helpers/staff";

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
      /** What the storefront's start route does with the link's token. */
      const exchange = (linkToken?: string) =>
        api.post(
          "/store/theme/preview/session",
          {},
          {
            headers: { ...store, ...(linkToken ? { "x-theme-preview-token": linkToken } : {}) },
            validateStatus: () => true,
          },
        );
      /** A session token for a fresh link of `headers`' staff member. */
      const sessionFor = async (headers: object) => {
        const link = await api.post("/admin/theme/preview", {}, opts(headers));
        const res = await exchange(tokenOf(link.data.url));
        expect(res.status).toBe(200);
        return res.data.token as string;
      };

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

      it("preview: a 60-second link, exchanged for a 30-minute session that reads the saved draft; audited; no draft = 400", async () => {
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
        const linkLeft = Date.parse(res.data.expires_at) - Date.now();
        expect(linkLeft).toBeGreaterThan(50_000);
        expect(linkLeft).toBeLessThanOrEqual(60_000);
        const link = tokenOf(res.data.url);

        // The link's token cannot read the draft itself: only a session token can.
        expect((await readPreview(link)).status).toBe(401);
        const ex = await exchange(link);
        expect(ex.status).toBe(200);
        expect(ex.headers["cache-control"]).toBe("private, no-store");
        const session = ex.data.token as string;
        expect(session).not.toBe(link);
        const sessionLeft = Date.parse(ex.data.expires_at) - Date.now();
        expect(sessionLeft).toBeGreaterThan(29 * 60_000);
        expect(sessionLeft).toBeLessThanOrEqual(30 * 60_000);
        // A session token is not a link: it cannot be exchanged again.
        expect((await exchange(session)).status).toBe(401);

        const read = await readPreview(session);
        expect(read.status).toBe(200);
        expect(read.data).toEqual({ theme: draftValue, expires_at: ex.data.expires_at });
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
        // No token is ever written to the audit log.
        expect(JSON.stringify(entry)).not.toContain(link);
        expect(JSON.stringify(entry)).not.toContain(session);

        // The draft is read on every use: a newer draft shows, a discarded one is null.
        const newer = { ...draftValue, hero: "b" };
        await api.post("/admin/theme/draft", { value: newer }, opts(owner.headers));
        expect((await readPreview(session)).data.theme).toEqual(newer);
        await api.delete("/admin/theme/draft", opts(owner.headers));
        expect((await readPreview(session)).data.theme).toBeNull();
      });

      it("a preview made during support access stops when the access ends or runs out", async () => {
        const draft = { value: { ...defaults, palette: palettes[1]!.id } };
        expect((await api.post("/admin/theme/draft", draft, opts(owner.headers))).status).toBe(200);
        const { user } = await staffUser(getContainer());
        const role = await api.post(
          `/admin/users/${user.id}/role`,
          { role: "developer" },
          opts(owner.headers),
        );
        expect(role.status).toBe(200);
        const path = `/admin/users/${user.id}/support-access`;
        const give = { duration: "1h", reason: "Look at the new theme draft" };
        const realNow = staffClock.now;
        try {
          for (const stop of ["ended", "ran out"]) {
            expect((await api.post(path, give, opts(owner.headers))).status).toBe(200);
            // Past the second in which giving access ended the older sessions.
            await new Promise((r) => setTimeout(r, 1000 - (Date.now() % 1000) + 20));
            const support = await staffHeaders(getContainer(), user.id);
            const session = await sessionFor(support);
            const link = tokenOf(
              (await api.post("/admin/theme/preview", {}, opts(support))).data.url,
            );
            expect([stop, (await readPreview(session)).status]).toEqual([stop, 200]);

            if (stop === "ended") {
              expect((await api.post(`${path}/end`, {}, opts(owner.headers))).status).toBe(200);
            } else {
              const later = realNow() + 61 * 60_000;
              staffClock.now = () => later; // the preview's own 30 minutes run on the real clock
            }
            expect([stop, (await readPreview(session)).status]).toEqual([stop, 401]);
            expect([stop, (await exchange(link)).status]).toEqual([stop, 401]);
          }
        } finally {
          staffClock.now = realNow;
        }
      });

      it("preview tokens: missing, forged, expired (link after 60 s, session after 30 min) or revoked → 401", async () => {
        await api.post("/admin/theme/draft", { value: defaults }, opts(owner.headers));
        const viewer = await withKeys(["theme.view"]);
        const session = await sessionFor(viewer.headers);
        expect((await readPreview(session)).status).toBe(200);

        expect((await readPreview()).status).toBe(401);
        expect((await exchange()).status).toBe(401);
        expect((await readPreview(`${session.slice(0, -2)}AA`)).status).toBe(401);
        expect((await readPreview("not-a-token")).status).toBe(401);
        expect((await exchange("not-a-token")).status).toBe(401);

        // A link older than 60 seconds is dead; a session older than 30 minutes too.
        const linkKey = previewKey(process.env, "link");
        const oldLink = signPreviewToken(viewer.user.id, Date.now() - 61_000, 60_000, linkKey);
        expect((await exchange(oldLink.token)).status).toBe(401);
        const freshLink = signPreviewToken(viewer.user.id, Date.now(), 60_000, linkKey);
        expect((await exchange(freshLink.token)).status).toBe(200);
        // A token signed with the session key is no link, and a link is no session.
        expect((await exchange(signPreviewToken(viewer.user.id).token)).status).toBe(401);
        expect((await readPreview(freshLink.token)).status).toBe(401);
        const oldSession = signPreviewToken(viewer.user.id, Date.now() - 31 * 60_000).token;
        expect((await readPreview(oldSession)).status).toBe(401);
        // The session outlives its link: still readable after the link is long dead.
        const longAfter = signPreviewToken(viewer.user.id, Date.now() - 29 * 60_000).token;
        expect((await readPreview(longAfter)).status).toBe(200);

        // Access removed: the same session and a fresh link stop working at once.
        const rbac = getContainer().resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
        await rbac.setUserRole(viewer.user.id, "warehouse_stock");
        expect((await readPreview(session)).status).toBe(401);
        const linkAfter = signPreviewToken(viewer.user.id, Date.now(), 60_000, linkKey).token;
        expect((await exchange(linkAfter)).status).toBe(401);
        // A deleted account too.
        const gone = await withKeys(["theme.view"]);
        const goneSession = await sessionFor(gone.headers);
        await getContainer().resolve(Modules.USER).deleteUsers([gone.user.id]);
        expect((await readPreview(goneSession)).status).toBe(401);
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
              { filename: "a.png", content: png(1, 1).toString("base64"), kind: "dark" },
              opts(owner.headers),
            )
          ).status,
        ).toBe(400);
      });

      it("square mark upload (issue 1423): square and at least 512 px, same byte checks; audited", async () => {
        const upload = (bytes: Buffer, slot: string = "mark") =>
          api.post(
            "/admin/theme/logo",
            { filename: "mark.png", content: bytes.toString("base64"), slot },
            opts(owner.headers),
          );
        const res = await upload(png(600, 600));
        expect(res.status).toBe(201);
        expect(res.data).toMatchObject({ width: 600, height: 600 });
        expect((await audits("media.upload"))[0]).toMatchObject({
          actor_user_id: owner.user.id,
          after: { purpose: "theme.logo", slot: "mark" },
        });
        expect((await upload(png(1024, 512))).status).toBe(400);
        expect((await upload(png(256, 256))).status).toBe(400);
        expect(
          (await upload(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).status,
        ).toBe(400);
        expect((await upload(png(600, 600), "favicon")).status).toBe(400);
        // A wide logo slot keeps its own rules (no square needed).
        expect((await upload(png(400, 96), "dark")).status).toBe(201);
      });

      it("square mark in the theme: square, at least 512 px, media host only; draft → publish → versions → rollback", async () => {
        const withMark = (mark: object) => ({ ...defaults, logos: { mark } });
        const save = (value: object) =>
          api.post("/admin/theme/draft", { value }, opts(owner.headers));

        // The media host answers the save checks (HEAD) as a 40 kB PNG.
        const realFetch = global.fetch;
        const spy = jest.spyOn(global, "fetch").mockImplementation(async (input, init) => {
          const url = typeof input === "string" ? input : input.toString();
          if (!url.startsWith(`${MEDIA}/`)) return realFetch(input, init);
          return new Response(null, {
            status: 200,
            headers: { "content-type": "image/png", "content-length": "40000" },
          });
        });
        try {
          const mark = { url: `${MEDIA}/mark.png`, width: 600, height: 600 };
          expect((await save(withMark(mark))).status).toBe(200);
          const published = await api.post(
            "/admin/theme/publish",
            { note: "mark" },
            opts(owner.headers),
          );
          expect(published.status).toBe(200);
          expect(published.data.value.logos).toEqual({ mark });
          // Without the mark again, then roll back to the version with it.
          const plain = await api.post(
            "/admin/theme/publish",
            { value: defaults, note: "no mark" },
            opts(owner.headers),
          );
          expect(plain.status).toBe(200);
          const back = await api.post(
            `/admin/theme/rollback/${published.data.version}`,
            {},
            opts(owner.headers),
          );
          expect(back.status).toBe(200);
          const live = (await api.get("/admin/settings/theme", opts(owner.headers))).data.value;
          expect(live.logos).toEqual({ mark });
        } finally {
          spy.mockRestore();
        }

        expect(
          (await save(withMark({ url: `${MEDIA}/m.png`, width: 600, height: 400 }))).status,
        ).toBe(400);
        expect(
          (await save(withMark({ url: `${MEDIA}/m.png`, width: 256, height: 256 }))).status,
        ).toBe(400);
        const foreign = await save(
          withMark({ url: "https://evil.example.test/m.png", width: 600, height: 600 }),
        );
        expect(foreign.status).toBe(400);
        expect(JSON.stringify(foreign.data)).toMatch(/logos\.mark/);
      });

      it("Package Builder in a draft preview (issue 1423): on only with a valid session token of a draft that switches it on", async () => {
        const quote = (token?: string) =>
          api.post(
            "/store/builder/cctv/quick-quote",
            { place: "home", cameras: 2, mount: "indoor" },
            {
              headers: { ...store, ...(token ? { "x-theme-preview-token": token } : {}) },
              validateStatus: () => true,
            },
          );
        const flags = defaults.flags as Record<string, boolean>;
        const off = { ...defaults, flags: { ...flags, package_builder: false } };
        const on = { ...defaults, flags: { ...flags, package_builder: true } };
        // The live shop has the builder off.
        expect(
          (await api.post("/admin/theme/publish", { value: off, note: "off" }, opts(owner.headers)))
            .status,
        ).toBe(200);
        expect((await quote()).status).toBe(404);

        // A draft that switches it on: only the previewing staff member gets past the gate.
        await api.post("/admin/theme/draft", { value: on }, opts(owner.headers));
        const session = await sessionFor(owner.headers);
        expect((await quote(session)).status).not.toBe(404);
        expect((await quote()).status).toBe(404);
        // A start-link token, a forged one and an expired one do not open it.
        const link = tokenOf(
          (await api.post("/admin/theme/preview", {}, opts(owner.headers))).data.url,
        );
        expect((await quote(link)).status).toBe(404);
        expect((await quote(`${session.slice(0, -2)}AA`)).status).toBe(404);
        const expired = signPreviewToken(
          owner.user.id,
          Date.now() - 60 * 60_000,
          60_000,
          previewKey(),
        );
        expect((await quote(expired.token)).status).toBe(404);

        // The draft switches it off again: closed for the preview too.
        await api.post("/admin/theme/draft", { value: off }, opts(owner.headers));
        expect((await quote(session)).status).toBe(404);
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
