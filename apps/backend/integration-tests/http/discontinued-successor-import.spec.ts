import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { staffUser } from "../helpers/staff";

jest.setTimeout(120 * 1000);

const ok = { validateStatus: () => true };

type Headers = { authorization: string };
type Reply = { status: number; data: { transaction_id: string; summary: unknown } };
type Api = {
  post: (url: string, body: unknown, config: Record<string, unknown>) => Promise<Reply>;
};

const HEADER =
  "Product Id,Product Handle,Product Title,Product Status,Product Metadata,Variant Title,Variant Option 1 Name,Variant Option 1 Value";
const jsonCell = (value: unknown, pad: string) =>
  `"${pad}${JSON.stringify(value).replace(/"/g, '""')}"`;

/** One new product (by handle) and one existing product (by id), both with a metadata column. */
function csv(tag: string, existingId: string, targetId: string, pad: string) {
  const keys = { successor_id: targetId, redirect_to_successor: true };
  return [
    HEADER,
    `,imported-${tag},Imported ${tag},draft,${jsonCell({ manufacturer_discontinued: true, ...keys, note: "new", title_bn: " নাম  এক " }, pad)},One,Size,One`,
    `${existingId},existing-${tag},Existing ${tag},published,${jsonCell({ ...keys, note: "changed", content_status: "unique" }, pad)},One,Size,One`,
  ].join("\n");
}

const form = (field: string, content: string) => {
  const body = new FormData();
  body.append(field, new Blob([content], { type: "text/csv" }), "products.csv");
  return body;
};

// Issue 1316: Medusa's CSV import maps a "Product Metadata" column to `metadata` and runs the
// batch workflow itself, past the guard on `POST /admin/products/batch`.
const routes: Record<
  string,
  (api: Api, headers: Headers, content: string, container: MedusaContainer) => Promise<Reply>
> = {
  // The deprecated route takes the file itself.
  "/admin/products/import": (api, headers, content) =>
    api.post("/admin/products/import", form("file", content), { headers, ...ok }),
  // The current one (used by the admin) takes the key of a file the browser has put in the
  // bucket through a presigned URL; here the file module stores it (no bucket in tests, and
  // `POST /admin/uploads` takes images only).
  "/admin/products/imports": async (api, headers, content, container) => {
    const file = await container
      .resolve(Modules.FILE)
      .createFiles({ filename: "products.csv", mimeType: "text/csv", content, access: "private" });
    return api.post(
      "/admin/products/imports",
      {
        file_key: file.id,
        originalname: "products.csv",
        extension: "csv",
        size: content.length,
        mime_type: "text/csv",
      },
      { headers, ...ok },
    );
  },
};

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("core CSV import cannot set the successor keys (issue 1316)", () => {
      beforeEach(async () => {
        resetRateLimits();
        await seedRoles(getContainer());
      });

      const products = () => getContainer().resolve(Modules.PRODUCT);

      const make = async (handle: string, metadata?: Record<string, unknown>) => {
        const [p] = await products().createProducts([
          { title: handle, handle, status: "published", metadata },
        ]);
        return p!;
      };

      const stripAudits = () =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "products.import.keys_stripped" });

      /** The import runs in the background after the confirm call returns. */
      const imported = async (handle: string, existingId: string, title: string) => {
        for (let i = 0; i < 100; i++) {
          const [created] = await products().listProducts({ handle });
          const [updated] = await products().listProducts({ id: existingId });
          if (created && updated?.title === title) return { created, updated };
          await new Promise((r) => setTimeout(r, 200));
        }
        throw new Error("The import did not write both products");
      };

      it.each(Object.keys(routes))(
        "%s strips them from new and existing products",
        async (path) => {
          const tag = path.endsWith("s") ? "chunks" : "legacy";
          // Manager: `catalogue.edit`, the permission of both import routes.
          const manager = await staffUser(getContainer(), "manager");
          const target = await make(`target-${tag}`);
          const old = await make(`old-${tag}`);
          const existing = await make(`existing-${tag}`, {
            manufacturer_discontinued: true,
            successor_id: old.id,
            redirect_to_successor: false,
            note: "before",
          });

          const upload = await routes[path]!(
            api as Api,
            manager.headers,
            // The deprecated route's CSV reader turns a plain JSON cell into an object, which
            // the normaliser then drops; behind a no-break space the cell stays text and is read.
            csv(tag, existing.id, target.id, tag === "legacy" ? "\u00a0" : ""),
            getContainer(),
          );
          expect(upload.status).toBe(202);
          expect(upload.data.summary).toEqual({ toCreate: 1, toUpdate: 1 });

          const confirm = await api.post(
            `${path}/${upload.data.transaction_id}/confirm`,
            {},
            { headers: manager.headers, ...ok },
          );
          expect(confirm.status).toBe(202);

          // Other columns of the row are written; the stored successor values stay as they were.
          const { created, updated } = await imported(
            `imported-${tag}`,
            existing.id,
            `Existing ${tag}`,
          );
          expect(created.metadata).toEqual({
            manufacturer_discontinued: true,
            note: "new",
            title_bn: "নাম এক",
          });
          expect(updated.metadata).toEqual({
            manufacturer_discontinued: true,
            successor_id: old.id,
            redirect_to_successor: false,
            note: "changed",
            content_status: "unique",
          });

          // One entry for the whole file, by the person who uploaded it (issue 1627).
          const entries = await stripAudits();
          expect(entries).toHaveLength(1);
          expect(entries[0]).toMatchObject({
            actor_user_id: manager.user.id,
            actor_role: "manager",
            entity_type: "products",
            after: { count: 2, handles: [`imported-${tag}`, `existing-${tag}`] },
          });
        },
      );

      // Issue 303: the content route's rules for the product text keys hold for a file too.
      it.each(Object.keys(routes))("%s refuses a file with HTML in a text key", async (path) => {
        const manager = await staffUser(getContainer(), "manager");
        const existing = await make("existing-html", { note: "before" });
        const cell = { successor_id: "prod_x", description_bn: "<script>alert(1)</script>" };
        const upload = await routes[path]!(
          api as Api,
          manager.headers,
          [
            HEADER,
            `${existing.id},existing-html,Renamed,published,${jsonCell(cell, path.endsWith("s") ? "" : "\u00a0")},One,Size,One`,
          ].join("\n"),
          getContainer(),
        );
        expect(upload.status).toBe(400);
        expect((upload.data as unknown as { message: string }).message).toContain("plain text");
        const [kept] = await products().listProducts({ id: existing.id });
        expect(kept).toMatchObject({ title: "existing-html", metadata: { note: "before" } });
        expect(await stripAudits()).toHaveLength(0);
      });

      // Issue 1627: a cell that leaves no key to merge would replace the stored metadata.
      it.each(
        Object.keys(routes).flatMap((path) => [
          [path, "{}", {}],
          [path, "null", null],
        ]),
      )("%s with a metadata cell of %s keeps the stored metadata", async (path, _name, value) => {
        const legacy = !(path as string).endsWith("s");
        const manager = await staffUser(getContainer(), "manager");
        const before = { manufacturer_discontinued: true, in_stock_min: 3, note: "before" };
        const existing = await make("existing-empty", before);

        const upload = await routes[path as string]!(
          api as Api,
          manager.headers,
          [
            HEADER,
            `,imported-empty,Imported,draft,,One,Size,One`,
            `${existing.id},existing-empty,Renamed,published,${jsonCell(value, legacy ? "\u00a0" : "")},One,Size,One`,
          ].join("\n"),
          getContainer(),
        );
        expect(upload.status).toBe(202);
        const confirm = await api.post(
          `${path}/${upload.data.transaction_id}/confirm`,
          {},
          { headers: manager.headers, ...ok },
        );
        expect(confirm.status).toBe(202);

        const { updated } = await imported("imported-empty", existing.id, "Renamed");
        expect(updated.metadata).toEqual(before);
        // Nothing guarded was in the file, so nothing is noted.
        expect(await stripAudits()).toHaveLength(0);
      });
    });
  },
});
