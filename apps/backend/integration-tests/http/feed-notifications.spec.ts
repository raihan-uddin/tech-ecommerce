import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules } from "@medusajs/framework/utils";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { staffUser } from "../helpers/staff";

jest.setTimeout(120 * 1000);

const ok = { validateStatus: () => true };

type Headers = { authorization: string };
type Notice = { channel: string; to: string; data: { title: string; description: string } };

const CSV = [
  "Product Handle,Product Title,Product Status,Variant Title,Variant Option 1 Name,Variant Option 1 Value",
  "noticed,Noticed,draft,One,Size,One",
].join("\n");

// Issue 1628: Medusa's import and export workflows end with a notice on the `feed` channel (the
// bell in the admin). With no provider for that channel the last step failed.
medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("admin feed notices of core imports and exports (issue 1628)", () => {
      beforeEach(async () => {
        resetRateLimits();
        await seedRoles(getContainer());
      });

      const feed = async (headers: Headers) => {
        const res = await api.get("/admin/notifications", { headers, ...ok });
        expect(res.status).toBe(200);
        return res.data.notifications as Notice[];
      };

      /** The workflow runs in the background: its last step is the notice. */
      const expectNotice = async (
        workflowId: string,
        transactionId: string,
        staff: { user: { id: string }; headers: Headers },
        title: string,
      ) => {
        let notices: Notice[] = [];
        for (let i = 0; i < 100 && !notices.length; i++) {
          await new Promise((r) => setTimeout(r, 200));
          notices = await feed(staff.headers);
        }
        expect(notices).toHaveLength(1);
        expect(notices[0]).toMatchObject({
          channel: "feed",
          to: staff.user.id,
          data: {
            title,
            description: expect.stringMatching(/completed successfully|order file is ready/),
          },
        });

        // No failed step: a finished run is removed, a failed one stays to be compensated.
        const engine = getContainer().resolve(Modules.WORKFLOW_ENGINE);
        let open: string[] = [];
        for (let i = 0; i < 50; i++) {
          const runs = await engine.listWorkflowExecutions({
            workflow_id: workflowId,
            transaction_id: transactionId,
          });
          open = runs.map((run) => run.state).filter((state) => state !== "done");
          if (!open.length) break;
          await new Promise((r) => setTimeout(r, 200));
        }
        expect(open).toEqual([]);
      };

      it.each([
        ["/admin/products/imports", "import-products-as-chunks"],
        ["/admin/products/import", "import-products"],
      ])("%s ends with the 'import completed' notice", async (path, workflowId) => {
        // Manager: `catalogue.edit`, the permission of both import routes.
        const manager = await staffUser(getContainer(), "manager");
        let body: unknown;
        if (path.endsWith("s")) {
          // The browser puts the file in the bucket through a presigned URL; here the file
          // module stores it (no bucket in tests).
          const file = await getContainer().resolve(Modules.FILE).createFiles({
            filename: "products.csv",
            mimeType: "text/csv",
            content: CSV,
            access: "private",
          });
          body = {
            file_key: file.id,
            originalname: "products.csv",
            extension: "csv",
            size: CSV.length,
            mime_type: "text/csv",
          };
        } else {
          body = new FormData();
          (body as FormData).append("file", new Blob([CSV], { type: "text/csv" }), "products.csv");
        }
        const upload = await api.post(path, body, { headers: manager.headers, ...ok });
        expect(upload.status).toBe(202);
        const confirm = await api.post(
          `${path}/${upload.data.transaction_id}/confirm`,
          {},
          { headers: manager.headers, ...ok },
        );
        expect(confirm.status).toBe(202);

        await expectNotice(workflowId, upload.data.transaction_id, manager, "Product import");
        const [product] = await getContainer()
          .resolve(Modules.PRODUCT)
          .listProducts({ handle: "noticed" });
        expect(product).toBeDefined();

        // The notice is the uploader's own: another member of staff does not get it.
        const other = await staffUser(getContainer(), "manager");
        expect(await feed(other.headers)).toEqual([]);
      });

      it.each([
        ["/admin/products/export", "export-products", "Product export"],
        ["/admin/orders/export", "export-orders-with-payment-status", "Order export"],
        ["/admin/customers/export", "export-customers", "Customer export"],
        ["/admin/inventory-items/export", "export-inventory-items", "Inventory export"],
      ])("%s ends with the 'export completed' notice", async (path, workflowId, title) => {
        // Owner: every export key (`customers.export`, `prices.view`, `stock.view`).
        const owner = await staffUser(getContainer(), "owner");
        const started = await api.post(path, {}, { headers: owner.headers, ...ok });
        expect(started.status).toBe(202);

        await expectNotice(workflowId, started.data.transaction_id, owner, title);
      });
    });
  },
});
