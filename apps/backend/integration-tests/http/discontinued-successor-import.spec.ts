import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import { createStep, createWorkflow } from "@medusajs/framework/workflows-sdk";
import { updateProductsWorkflow } from "@medusajs/medusa/core-flows";
import { TOO_MANY_LEVELS } from "../../src/lib/plain-path";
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

      const markAudits = () =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "product.content_mark.clear" });

      /** Entries are written just after the workflow: waits for `n`, then a moment for too many. */
      const markEntries = async (n: number) => {
        for (let i = 0; i < 50 && (await markAudits()).length < n; i++) {
          await new Promise((r) => setTimeout(r, 100));
        }
        await new Promise((r) => setTimeout(r, 300));
        const entries = await markAudits();
        expect(entries).toHaveLength(n);
        return entries;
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

      /**
       * Imports the new products of these lines and then the existing ones: one file holds only one
       * kind (issue 1964), and one import runs at a time.
       */
      const importLines = async (path: string, headers: Headers, content: string) => {
        const [header, ...lines] = content.split("\n");
        const summaries: unknown[] = [];
        for (const file of [
          lines.filter((line) => line.startsWith(",")),
          lines.filter((line) => !line.startsWith(",")),
        ]) {
          const upload = await routes[path]!(
            api as Api,
            headers,
            [header, ...file].join("\n"),
            getContainer(),
          );
          expect(upload.status).toBe(202);
          summaries.push(upload.data.summary);
          let status = 409;
          for (let i = 0; i < 100 && status === 409; i++) {
            if (i) await new Promise((r) => setTimeout(r, 100));
            const url = `${path}/${upload.data.transaction_id}/confirm`;
            status = (await api.post(url, {}, { headers, ...ok })).status;
          }
          expect(status).toBe(202);
        }
        return summaries;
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

          const summaries = await importLines(
            path,
            manager.headers,
            // The deprecated route's CSV reader turns a plain JSON cell into an object, which
            // the normaliser then drops; behind a no-break space the cell stays text and is read.
            csv(tag, existing.id, target.id, tag === "legacy" ? "\u00a0" : ""),
          );
          expect(summaries).toEqual([
            { toCreate: 1, toUpdate: 0 },
            { toCreate: 0, toUpdate: 1 },
          ]);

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

          // One entry for each file, by the person who uploaded it (issue 1627).
          const entries = await stripAudits();
          expect(entries).toHaveLength(2);
          for (const handle of [`imported-${tag}`, `existing-${tag}`]) {
            expect(entries).toContainEqual(
              expect.objectContaining({
                actor_user_id: manager.user.id,
                actor_role: "manager",
                entity_type: "products",
                after: expect.objectContaining({ count: 1, handles: [handle] }),
              }),
            );
          }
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

        await importLines(
          path as string,
          manager.headers,
          [
            HEADER,
            `,imported-empty,Imported,draft,,One,Size,One`,
            `${existing.id},existing-empty,Renamed,published,${jsonCell(value, legacy ? "\u00a0" : "")},One,Size,One`,
          ].join("\n"),
        );

        const { updated } = await imported("imported-empty", existing.id, "Renamed");
        expect(updated.metadata).toEqual(before);
        // Nothing guarded was in the file, so nothing is noted.
        expect(await stripAudits()).toHaveLength(0);
      });

      // Issue 1739: the mark says whose text the description is, so new text clears it.
      it.each(Object.keys(routes))(
        "%s clears the content mark only where the file changes the description",
        async (path) => {
          const manager = await staffUser(getContainer(), "manager");
          const cell = (value: unknown) => jsonCell(value, path.endsWith("s") ? "" : "\u00a0");
          const marked = { content_status: "unique", note: "before" };
          const rows = {
            changed: ["New words.", cell({ note: "after" })],
            "changed-no-metadata": ["New words.", ""],
            same: ["Old words.", cell({ note: "after" })],
            // An exported file sent back: every row carries the stored mark.
            "mark-sent-back": ["New words.", cell(marked)],
            "same-sent-back": ["Old words.", cell(marked)],
            "sets-mark": ["New words.", cell({ content_status: "distributor_copy" })],
          };
          const ids: Record<string, string> = {};
          for (const handle of Object.keys(rows)) {
            const [p] = await products().createProducts([
              {
                title: handle,
                handle,
                status: "published",
                description: "Old words.",
                metadata: marked,
              },
            ]);
            ids[handle] = p!.id;
          }
          await importLines(
            path,
            manager.headers,
            [
              "Product Id,Product Handle,Product Title,Product Status,Product Description,Product Metadata,Variant Title,Variant Option 1 Name,Variant Option 1 Value",
              ...Object.entries(rows).map(
                ([h, [text, meta]]) =>
                  `${ids[h]},${h},${h} new,published,${text},${meta},One,Size,One`,
              ),
              `,imported-marks,Imported,draft,Words.,,One,Size,One`,
            ].join("\n"),
          );
          await imported("imported-marks", ids.changed!, "changed new");
          const read = async (h: string) => {
            const p = await products().retrieveProduct(ids[h]!);
            return [p.description, p.metadata];
          };
          // The rows are written first and the marks cleared next, in the same background run.
          for (let i = 0; i < 100; i++) {
            const [, metadata] = await read("changed");
            if (!(metadata as Record<string, unknown>).content_status) break;
            await new Promise((r) => setTimeout(r, 200));
          }
          expect(await read("changed")).toEqual(["New words.", { note: "after" }]);
          expect(await read("changed-no-metadata")).toEqual(["New words.", { note: "before" }]);
          expect(await read("same")).toEqual(["Old words.", { ...marked, note: "after" }]);
          expect(await read("mark-sent-back")).toEqual(["New words.", { note: "before" }]);
          expect(await read("same-sent-back")).toEqual(["Old words.", marked]);
          expect(await read("sets-mark")).toEqual([
            "New words.",
            { note: "before", content_status: "distributor_copy" },
          ]);
          // One entry for the file, with exactly the products that lost their mark.
          const [entry] = await markEntries(1);
          expect(entry).toMatchObject({
            actor_user_id: manager.user.id,
            actor_role: "manager",
            entity_type: "product",
            entity_id: null,
            after: { content_status: null, count: 3 },
          });
          const was = entry!.before as { content_status: Record<string, string[]> };
          expect(Object.keys(was.content_status)).toEqual(["unique"]);
          expect([...was.content_status.unique!].sort()).toEqual(
            [ids.changed, ids["changed-no-metadata"], ids["mark-sent-back"]].sort(),
          );
        },
      );

      it.each(Object.keys(routes))(
        "%s: a metadata column with too many levels is refused",
        async (path) => {
          const { headers } = await staffUser(getContainer(), "owner");
          const deep = JSON.parse("[".repeat(1500) + "]".repeat(1500));
          const file = `${HEADER}\n,deep,Deep,draft,${jsonCell({ a: deep }, "")},One,Size,One`;
          const refused = await routes[path]!(api as Api, headers, file, getContainer());
          expect([refused.status, refused.data]).toMatchObject([
            400,
            { message: expect.stringContaining(TOO_MANY_LEVELS) },
          ]);
        },
      );

      it("a write of hundreds of products clears their marks in one update, and none when no text changed", async () => {
        const service = products();
        const created = await service.createProducts(
          Array.from({ length: 300 }, (_, i) => ({
            title: `Bulk ${i}`,
            handle: `bulk-${i}`,
            description: "Old words.",
            metadata: { content_status: "unique", note: i },
          })),
        );
        const marks = async () => {
          const all = await service.listProducts(
            { id: created.map((p) => p.id) },
            { select: ["id", "metadata"], take: 300 },
          );
          expect(all).toHaveLength(300);
          return all.filter((p) => p.metadata?.content_status === "unique").length;
        };
        const update = (write: (id: string, i: number) => object) =>
          updateProductsWorkflow(getContainer()).run({
            input: { products: created.map((p, i) => ({ id: p.id, ...write(p.id, i) })) },
          });
        const calls = jest.spyOn(service, "updateProducts");
        try {
          // A price list or an export sent back: other fields, the same description.
          await update((_id, i) => ({ title: `Renamed ${i}`, description: "Old words." }));
          expect(await marks()).toBe(300);
          expect(calls).not.toHaveBeenCalled();
          await update((_id, i) => ({ description: i < 250 ? "New words." : "Old words." }));
          expect(await marks()).toBe(50);
          expect(calls).toHaveBeenCalledTimes(1);
          // One entry however many products: the full count, and the first 200 ids.
          const [entry] = await markEntries(1);
          expect(entry).toMatchObject({ entity_id: null, after: { count: 250 } });
          const was = entry!.before as { content_status: { unique: string[] } };
          expect(new Set(was.content_status.unique).size).toBe(200);
        } finally {
          calls.mockRestore();
        }
      });

      it("puts the marks back when the workflow fails after the update", async () => {
        const [a, b] = await products().createProducts(
          ["unique", "distributor_copy"].map((content_status, i) => ({
            title: content_status,
            handle: `undo-${i}`,
            description: "Old words.",
            metadata: { content_status, note: "before" },
          })),
        );
        const cleared = jest.fn();
        const fail = createStep(
          "test-1739-fail",
          async (_: { updated: unknown }, { container }) => {
            const seen = await container
              .resolve(Modules.PRODUCT)
              .listProducts({ id: [a!.id, b!.id] });
            cleared(seen.map((p) => p.metadata));
            throw new Error("stop");
          },
        );
        const failing = createWorkflow(
          "test-1739-undo",
          (input: { products: { id: string }[] }) => {
            const updated = updateProductsWorkflow.runAsStep({ input });
            fail({ updated });
          },
        );
        const write = [a!, b!].map((p) => ({ id: p.id, description: "New words." }));
        const { errors } = await failing(getContainer()).run({
          input: { products: write },
          throwOnError: false,
        });
        expect(errors.map((e) => (e.error as Error).message)).toEqual(["stop"]);
        expect(cleared).toHaveBeenCalledWith([{ note: "before" }, { note: "before" }]);
        for (const p of [a!, b!]) {
          expect(await products().retrieveProduct(p.id)).toMatchObject({
            description: "Old words.",
            metadata: { content_status: p.title, note: "before" },
          });
        }
        // The log cannot be corrected, so it says nothing about marks that are still there.
        await markEntries(0);
      });
    });
  },
});
