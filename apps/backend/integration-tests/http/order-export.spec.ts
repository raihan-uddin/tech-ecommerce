import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { basename } from "node:path";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { retryPrivateFiles } from "../../src/lib/private-files";
import { cashOrderShop } from "../helpers/cod-open-payment";
import { staffUser } from "../helpers/staff";

jest.setTimeout(300 * 1000);

// "Export" on Medusa's order list (issue 2524): the file says the same about money as the list.

type Notice = {
  channel: string;
  data: { title: string; description: string; file?: { url: string } };
};

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("the file of the order list's Export button", () => {
      const shop = cashOrderShop({ api, getContainer });
      const { newOrder, advance, edit, pack, capture, opts } = shop;

      /** Presses Export, waits for the notice and reads the file as rows by their heading. */
      const exported = async (query = "", staff = shop.now().owner) => {
        const options = { headers: staff.headers, validateStatus: () => true };
        const feed = async () =>
          (
            (await api.get("/admin/notifications?limit=100", options)).data
              .notifications as Notice[]
          ).filter((n) => n.channel === "feed");
        const known = (await feed()).length;
        const started = await api.post(`/admin/orders/export${query}`, {}, options);
        expect(started.status).toBe(202);
        let all: Notice[] = [];
        for (let i = 0; i < 150 && all.length <= known; i++) {
          await new Promise((r) => setTimeout(r, 200));
          all = await feed();
        }
        expect(all).toHaveLength(known + 1);
        const files = all.flatMap((n) => n.data.file?.url ?? []).sort();
        const key = decodeURIComponent(basename(new URL(files.at(-1)!).pathname));
        const text = (await getContainer().resolve(Modules.FILE).getAsBuffer(key)).toString();
        const [head, ...lines] = text
          .replace(/^\uFEFF/, "")
          .trim()
          .split(/\r?\n/)
          .map((l) => l.split(","));
        return {
          key,
          text,
          head: head!,
          rows: lines.map((l) => Object.fromEntries(l.map((v, i) => [head![i]!, v]))),
        };
      };
      const list = async () =>
        (await api.get("/admin/orders?limit=100", opts())).data.orders as {
          id: string;
          payment_status: string;
          fulfillment_status: string;
          paid_too_much?: number;
        }[];

      it("an advance, an added product and all the cash: the same status as the list", async () => {
        const paid = await newOrder(1);
        expect((await advance(paid, 1000)).status).toBe(200);
        await edit(paid, 2);
        const parcel = await pack(paid, 2);
        await parcel.ship();
        await parcel.deliver();
        expect((await capture(paid)).status).toBe(200);

        const owes = await newOrder(1);
        expect((await advance(owes, 1000)).status).toBe(200);
        const open = await newOrder(1);
        const over = await newOrder(2);
        expect((await advance(over)).status).toBe(200);
        await edit(over, 1);

        const { rows, head } = await exported();
        // Medusa's columns in Medusa's order, and ours beside the payment status.
        expect(head.join("|")).toBe(
          "Order_ID|Display_ID|Order status|Date|Customer First name|Customer Last name|Customer Email|Customer ID|" +
            "Shipping Address 1|Shipping Address 2|Shipping Country Code|Shipping City|Shipping Postal Code|" +
            "Shipping Region ID|Fulfillment Status|Payment Status|Paid too much|Subtotal|Shipping Total|" +
            "Discount Total|Tax Total|Total|Currency Code",
        );
        const row = (id: string) => rows.find((r) => r.Order_ID === id)!;
        expect(row(paid)).toMatchObject({ "Payment Status": "captured", Total: "10080" });
        for (const o of await list()) {
          expect([row(o.id)["Payment Status"], row(o.id)["Fulfillment Status"]]).toEqual([
            o.payment_status,
            o.fulfillment_status,
          ]);
          expect(Number(row(o.id)["Paid too much"])).toBe(o.paid_too_much ?? 0);
        }
        expect(row(owes)["Payment Status"]).toBe("partially_captured");
        expect(row(open)["Payment Status"]).toBe("authorized");
        expect(row(over)).toMatchObject({ "Payment Status": "captured", "Paid too much": "5000" });
      });

      /** Rows only: orders without money, as many as the test needs. */
      const many = (orders: object[]) =>
        getContainer()
          .resolve(Modules.ORDER)
          .createOrders(
            orders.map((o) => ({ currency_code: "bdt", email: "shopper@example.test", ...o })),
          );

      it("more orders than one batch: each one once, oldest first; filters and drafts as in the list", async () => {
        const made = await many([
          ...Array.from({ length: 120 }, () => ({ status: "pending" })),
          { status: "archived" },
        ]);
        const [draft] = await many([{ status: "draft", is_draft_order: true }]);
        const { rows } = await exported();
        const ids = rows.map((r) => r.Order_ID);
        expect(ids).toEqual(made.map((o) => o.id).sort());
        expect(ids).not.toContain(draft!.id);

        const archived = await exported("?status[]=archived");
        expect(archived.rows.map((r) => r["Order status"])).toEqual(["archived"]);
        expect((await exported("?status[]=draft")).rows).toEqual([]);
      });

      const sql = async (query: string, values: unknown[] = []) =>
        (
          (await getContainer()
            .resolve(ContainerRegistrationKeys.PG_CONNECTION)
            .raw(query, values as string[])) as { rows: Record<string, unknown>[] }
        ).rows;

      it("an order that leaves the filter meanwhile pushes no other one out; dates in Dhaka time", async () => {
        const made = await many(Array.from({ length: 60 }, () => ({ status: "pending" })));
        const ids = made.map((o) => o.id).sort();
        await sql(`update "order" set created_at = '2026-12-10T20:30:00Z' where id = ?`, [ids[0]]);
        const orders = getContainer().resolve(Modules.ORDER);
        const read = orders.listAndCountOrders.bind(orders);
        let asked = 0;
        const spy = jest.spyOn(orders, "listAndCountOrders");
        spy.mockImplementation(async (...args) => {
          if (++asked === 2) await orders.completeOrder(ids.slice(0, 10));
          return (await read(...(args as Parameters<typeof read>))) as never;
        });
        const { rows } = await exported("?status[]=pending").finally(() => spy.mockRestore());
        expect(asked).toBe(2);
        expect(rows.map((r) => r.Order_ID)).toEqual(ids);
        expect(rows[0]!.Date).toBe("2026-12-11 02:30");
      });

      it("the file is deleted after 7 days, and no other file", async () => {
        const files = getContainer().resolve(Modules.FILE);
        const other = async (filename: string) =>
          (
            await files.createFiles({
              filename,
              mimeType: "text/plain",
              content: Buffer.from("test").toString("base64"),
              access: "private",
            })
          ).id;
        const others = [
          await other("contact-ticket-1.txt"),
          await other("builder-quotation-1.txt"),
          await other("1767000000000-order-exports.csv"),
        ];
        await newOrder(1);
        const { key } = await exported();
        const [listed] = await sql(
          `select file_key, round(extract(epoch from delete_after - created_at) / 3600)::int as hours
             from private_file_deletion`,
        );
        expect(listed).toEqual({ file_key: key, hours: 168 });
        expect(await retryPrivateFiles(getContainer())).toEqual({ deleted: 0, failed: 0 });
        expect((await files.getAsBuffer(key)).length).toBeGreaterThan(0);

        await sql(`update private_file_deletion set delete_after = now() - interval '1 minute'`);
        expect(await retryPrivateFiles(getContainer())).toEqual({ deleted: 1, failed: 0 });
        await expect(files.getAsBuffer(key)).rejects.toThrow();
        for (const id of others) expect(String(await files.getAsBuffer(id))).toBe("test");
        expect(await sql(`select id from private_file_deletion`)).toEqual([]);
      });

      it("text that a spreadsheet would run as a formula stays text; Bangla is readable", async () => {
        const first_name = "Test";
        const address = (address_1: string) => ({ first_name, address_1, city: "ঢাকা" });
        await many(
          ["=1+1", "+1", "-1", "@SUM(A1)", "\t=1"].map((a) => ({
            status: "pending",
            shipping_address: address(a),
          })),
        );
        const { text, rows } = await exported();
        expect(text.startsWith("\uFEFFOrder_ID,")).toBe(true);
        const wanted = ["'=1+1", "'+1", "'-1", "'@SUM(A1)", "'\t=1"];
        expect(rows.map((r) => r["Shipping Address 1"]).sort()).toEqual(wanted.sort());
        expect(rows[0]!["Shipping City"]).toBe("ঢাকা");
      });

      it("only roles that may export, and the activity log says who did", async () => {
        await newOrder(1);
        const accounts = await staffUser(getContainer(), "accounts");
        const { key } = await exported("?q=01712345001&status[]=pending", accounts);
        const log = await getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "orders.export" });
        expect(log.map((e) => e.actor_user_id)).toEqual([accounts.user.id]);
        // The names of the filters, never what was typed.
        expect(log[0]!.after).toEqual({ file: "orders", filters: ["q", "status"] });

        const sales = await staffUser(getContainer(), "sales_showroom");
        const asSales = { headers: sales.headers, validateStatus: () => true };
        expect((await api.post("/admin/orders/export", {}, asSales)).status).toBe(403);
        const read = (staff: typeof sales) =>
          api.get(`/admin/uploads/${key}`, { headers: staff.headers, validateStatus: () => true });
        expect((await read(sales)).status).toBe(403);
        expect((await read(accounts)).status).toBe(200);
      });

      it("something goes wrong half way: a notice, and the half file goes, at the latest with the next run of the job", async () => {
        await many(Array.from({ length: 60 }, () => ({ status: "pending" })));
        const files = getContainer().resolve(Modules.FILE);
        const gone = jest.spyOn(files, "deleteFiles");
        gone.mockRejectedValueOnce(new Error("test: the storage is down"));
        const orders = getContainer().resolve(Modules.ORDER);
        const read = orders.listAndCountOrders.bind(orders);
        let asked = 0;
        jest.spyOn(orders, "listAndCountOrders").mockImplementation(async (...args) => {
          if (++asked > 1) throw new Error("test: the database went away");
          return (await read(...(args as Parameters<typeof read>))) as never;
        });
        const { headers } = shop.now().owner;
        const options = { headers, validateStatus: () => true };
        expect((await api.post("/admin/orders/export", {}, options)).status).toBe(202);
        let notices: Notice[] = [];
        for (let i = 0; i < 100 && !notices.length; i++) {
          await new Promise((r) => setTimeout(r, 200));
          notices = (await api.get("/admin/notifications?limit=100", options)).data.notifications;
        }
        expect(notices).toHaveLength(1);
        expect(notices[0]!.data.description).toContain("could not be made");
        expect(notices[0]!.data.file).toBeUndefined();
        expect(asked).toBeGreaterThan(1);
        const [key] = gone.mock.calls[0] as unknown as [string];
        expect(key).toContain("order-exports");
        expect((await files.getAsBuffer(key)).length).toBeGreaterThan(0);
        expect(await retryPrivateFiles(getContainer())).toEqual({ deleted: 1, failed: 0 });
        await expect(files.getAsBuffer(key)).rejects.toThrow();
      });
    });
  },
});
