import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { staffUser } from "../helpers/staff";

jest.setTimeout(120 * 1000);

const ok = { validateStatus: () => true };

type Headers = { authorization: string };
type Reply = { status: number; data: { transaction_id: string; summary: unknown } };
type Api = {
  post: (url: string, body: unknown, config: Record<string, unknown>) => Promise<Reply>;
};

/** One new product (by handle) and one existing product (by id), both with a metadata column. */
function csv(tag: string, existingId: string, targetId: string, pad: string) {
  const cell = (value: unknown) => `"${pad}${JSON.stringify(value).replace(/"/g, '""')}"`;
  const keys = { successor_id: targetId, redirect_to_successor: true };
  return [
    "Product Id,Product Handle,Product Title,Product Status,Product Metadata,Variant Title,Variant Option 1 Name,Variant Option 1 Value",
    `,imported-${tag},Imported ${tag},draft,${cell({ manufacturer_discontinued: true, ...keys, note: "new" })},One,Size,One`,
    `${existingId},existing-${tag},Existing ${tag},published,${cell({ ...keys, note: "changed" })},One,Size,One`,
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
          expect(created.metadata).toEqual({ manufacturer_discontinued: true, note: "new" });
          expect(updated.metadata).toEqual({
            manufacturer_discontinued: true,
            successor_id: old.id,
            redirect_to_successor: false,
            note: "changed",
          });
        },
      );
    });
  },
});
