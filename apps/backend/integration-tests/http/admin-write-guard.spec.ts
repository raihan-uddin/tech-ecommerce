import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { staffUser } from "../helpers/staff";
import { IMPORT_NEEDS_STORAGE } from "../../src/lib/upload-types";

jest.setTimeout(120 * 1000);

const ok = { validateStatus: () => true };

// A 1×1 PNG, and an HTML page.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const HTML = Buffer.from('<!doctype html><form method="post"></form>');

// Security review 12 Dec, H1 (issue 371): admin writes only from the admin, as JSON; public
// uploads are images only.
medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("admin write guard and upload types (H1)", () => {
      let adminOrigin: string;

      beforeEach(async () => {
        resetRateLimits();
        await seedRoles(getContainer());
        const { adminCors } = getContainer().resolve(ContainerRegistrationKeys.CONFIG_MODULE)
          .projectConfig.http;
        adminOrigin = adminCors.split(",")[0]!.trim();
      });

      const roleOf = async (userId: string) =>
        (await getContainer().resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE).getAccess(userId))
          .role;

      it("refuses a form post from another sub-domain, a bad Origin and a non-JSON body", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const writer = await staffUser(container, "writer");
        const path = `/admin/users/${writer.user.id}/role`;

        // The finding: a self-submitting form on media.<domain>, opened by the Owner.
        const form = await api.post(path, "role=owner", {
          headers: {
            ...owner.headers,
            "content-type": "application/x-www-form-urlencoded",
            "sec-fetch-site": "same-site",
            origin: "https://media.example.com",
          },
          ...ok,
        });
        expect(form.status).toBe(403);
        expect(await roleOf(writer.user.id)).toBe("writer");

        // Cross-site, also as JSON.
        const cross = await api.post(
          path,
          { role: "owner" },
          {
            headers: { ...owner.headers, "sec-fetch-site": "cross-site" },
            ...ok,
          },
        );
        expect(cross.status).toBe(403);

        // A JSON write with an Origin that is not the admin's.
        for (const origin of ["https://evil.example", "null", `${adminOrigin}.evil.example`]) {
          const bad = await api.post(
            path,
            { role: "owner" },
            {
              headers: { ...owner.headers, origin },
              ...ok,
            },
          );
          expect(bad.status).toBe(403);
        }

        // Browsers without Sec-Fetch-Site: a form body is refused by its type.
        for (const type of ["application/x-www-form-urlencoded", "text/plain"]) {
          const res = await api.post(path, "role=owner", {
            headers: { ...owner.headers, "content-type": type },
            ...ok,
          });
          expect(res.status).toBe(415);
        }
        // Multipart only on the upload routes.
        const multipart = await api.post(path, new FormData(), { headers: owner.headers, ...ok });
        expect(multipart.status).toBe(415);
        expect(await roleOf(writer.user.id)).toBe("writer");
      });

      it("a normal JSON write from the admin origin still works; reads and DELETE are untouched", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const writer = await staffUser(container, "writer");
        const headers = { ...owner.headers, origin: adminOrigin, "sec-fetch-site": "same-origin" };

        const res = await api.post(
          `/admin/users/${writer.user.id}/role`,
          { role: "content_seo" },
          { headers, ...ok },
        );
        expect(res.status).toBe(200);
        expect(await roleOf(writer.user.id)).toBe("content_seo");

        // A cross-site GET is not a write (the guard leaves it to RBAC).
        const read = await api.get("/admin/users", {
          headers: { ...owner.headers, "sec-fetch-site": "cross-site" },
          ...ok,
        });
        expect(read.status).toBe(200);

        // DELETE without a body type passes the guard.
        const { items } = (
          await api.post(
            "/admin/media",
            { files: [{ filename: "a.png", content: PNG.toString("base64") }] },
            { headers: owner.headers },
          )
        ).data;
        const del = await api.delete(`/admin/media/${items[0].id}`, { headers, ...ok });
        expect(del.status).toBe(200);
      });

      // The new admin at panel.<domain> (issue 2308) asks the API from its own server, over the
      // Docker network: a bearer token, JSON, the staff member's address, and no Origin or
      // Sec-Fetch-Site (no browser). ADMIN_CORS and AUTH_CORS do not list panel.<domain>.
      it("a write from the new admin's server passes; a browser on panel.<domain> straight to the API is refused", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const writer = await staffUser(container, "writer");
        const path = `/admin/users/${writer.user.id}/role`;
        const server = { ...owner.headers, "x-forwarded-for": "203.0.113.7" };

        const fromServer = await api.post(
          path,
          { role: "content_seo" },
          { headers: server, ...ok },
        );
        expect(fromServer.status).toBe(200);
        expect(await roleOf(writer.user.id)).toBe("content_seo");

        const panel = `https://panel.${new URL(adminOrigin).hostname.replace(/^admin\./, "")}`;
        const { adminCors, authCors } = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE)
          .projectConfig.http;
        expect(adminCors).not.toContain("panel.");
        expect(authCors).not.toContain("panel.");
        for (const headers of [
          { origin: panel, "sec-fetch-site": "same-site" },
          { origin: panel },
          { "sec-fetch-site": "same-site" },
        ]) {
          const res = await api.post(
            path,
            { role: "owner" },
            { headers: { ...owner.headers, ...headers }, ...ok },
          );
          expect([headers, res.status]).toEqual([headers, 403]);
        }
        expect(await roleOf(writer.user.id)).toBe("content_seo");
      });

      it("the same check for every way to delete a file: Medusa's own route is closed (issue 1970)", async () => {
        const owner = await staffUser(getContainer(), "owner");
        const { files } = (
          await api.post("/admin/uploads", uploadForm(PNG, "a.png", "image/png"), {
            headers: owner.headers,
          })
        ).data;
        const id = encodeURIComponent(files[0].id);
        for (const path of [
          `/admin/uploads/${id}`,
          `/admin/uploads/${id}/`,
          `/ADMIN/Uploads/${id}`,
        ]) {
          const res = await api.delete(path, { headers: owner.headers, ...ok });
          expect([path, res.status]).toEqual([path, 403]);
        }
        const stored = await getContainer().resolve(Modules.FILE).getAsBuffer(files[0].id);
        expect(stored.equals(PNG)).toBe(true);
      });

      function uploadForm(content: Buffer, name: string, type: string) {
        const form = new FormData();
        form.append("files", new Blob([new Uint8Array(content)], { type }), name);
        return form;
      }

      it("uploads: images only, typed from their bytes", async () => {
        const writer = await staffUser(getContainer(), "writer");
        const upload = (content: Buffer, name: string, type: string) =>
          api.post("/admin/uploads", uploadForm(content, name, type), {
            headers: writer.headers,
            ...ok,
          });

        expect((await upload(HTML, "promo.html", "text/html")).status).toBe(400);
        expect((await upload(HTML, "promo.png", "image/png")).status).toBe(400);
        const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>');
        expect((await upload(svg, "logo.svg", "image/svg+xml")).status).toBe(400);
        // One bad file refuses the whole request.
        const mixed = new FormData();
        mixed.append("files", new Blob([new Uint8Array(PNG)], { type: "image/png" }), "a.png");
        mixed.append("files", new Blob([new Uint8Array(HTML)], { type: "image/png" }), "b.png");
        const both = await api.post("/admin/uploads", mixed, { headers: writer.headers, ...ok });
        expect(both.status).toBe(400);

        // A real PNG uploads; a PNG declared as HTML is stored as a PNG.
        const png = await upload(PNG, "banner.png", "image/png");
        expect(png.status).toBe(200);
        expect(png.data.files[0].url).toMatch(/\.png$/);
        const renamed = await upload(PNG, "banner.html", "text/html");
        expect(renamed.status).toBe(200);
        expect(renamed.data.files[0].url).toMatch(/\.png$/);

        // Presigned uploads skip the byte check, so they are private only.
        const presigned = await api.post(
          "/admin/uploads/presigned-urls",
          { originalname: "promo.html", mime_type: "text/html", size: 10, access: "public" },
          { headers: writer.headers, ...ok },
        );
        expect(presigned.status).toBe(400);

        // The product import: without file storage, as here, it says so.
        const imported = await api.post(
          "/admin/uploads/presigned-urls",
          { originalname: "products.csv", mime_type: "text/csv", size: 10 },
          { headers: writer.headers, ...ok },
        );
        expect([imported.status, imported.data.message]).toEqual([400, IMPORT_NEEDS_STORAGE]);
      });

      it("staff login still works as JSON from the admin; a form login is refused", async () => {
        const container = getContainer();
        const email = "login-guard@example.test";
        const password = "a-long-test-password";
        const user = await container.resolve(Modules.USER).createUsers({ email });
        await container
          .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
          .setUserRole(user.id, "owner");
        const auth = container.resolve(Modules.AUTH);
        const { authIdentity } = await auth.register("emailpass", { body: { email, password } });
        await auth.updateAuthIdentities({
          id: authIdentity!.id,
          app_metadata: { user_id: user.id },
        });

        const login = await api.post(
          "/auth/user/emailpass",
          { email, password },
          { headers: { origin: adminOrigin, "sec-fetch-site": "same-origin" }, ...ok },
        );
        expect(login.status).toBe(200);
        expect(typeof login.data.token).toBe("string");

        // The token works for the admin API.
        const me = await api.get("/admin/users/me", {
          headers: { authorization: `Bearer ${login.data.token}` },
          ...ok,
        });
        expect(me.status).toBe(200);

        const form = await api.post(
          "/auth/user/emailpass",
          `email=${encodeURIComponent(email)}&password=${password}`,
          { headers: { "content-type": "application/x-www-form-urlencoded" }, ...ok },
        );
        expect(form.status).toBe(415);
        const sameSite = await api.post(
          "/auth/user/emailpass",
          { email, password },
          { headers: { "sec-fetch-site": "same-site" }, ...ok },
        );
        expect(sameSite.status).toBe(403);
      });
    });
  },
});
