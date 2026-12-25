import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules } from "@medusajs/framework/utils";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);
const [client] = loadAllClients();
const ok = { validateStatus: () => true };

type Customer = { id: string; email: string; phone: string | null };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("customers: Medusa admin list, detail and phone search (#333)", () => {
      let staff: Awaited<ReturnType<typeof staffUser>>;
      let amina: Customer;
      let babul: Customer;

      const search = async (q: string, headers: object = staff.headers) => {
        const res = await api.get(`/admin/customers?q=${encodeURIComponent(q)}`, {
          headers,
          ...ok,
        });
        expect(res.status).toBe(200);
        return (res.data.customers as Customer[]).map((c) => c.email).sort();
      };

      beforeEach(async () => {
        const container = getContainer();
        await seedRoles(container);
        const seeded = await seedStore(container, client!);
        resetRateLimits(); // each test signs a customer up
        staff = await staffUser(container, "sales_showroom");
        // Amina signs up with her phone (stored as 01XXXXXXXXX, like every customer of the store).
        const reg = await api.post("/auth/customer/phonepass/register", {
          phone: "01712345678",
          password: "test-password-1",
        });
        const created = await api.post(
          "/store/customers",
          { email: "amina@example.test", first_name: "Amina" },
          {
            headers: {
              authorization: `Bearer ${reg.data.token}`,
              "x-publishable-api-key": seeded.publishableKey,
            },
          },
        );
        amina = created.data.customer;
        // Staff add Babul in admin, typing the number in international form.
        const owner = await staffUser(container, "owner");
        const added = await api.post(
          "/admin/customers",
          { email: "babul@example.test", first_name: "Babul", phone: "+880 1812-345678" },
          { headers: owner.headers, ...ok },
        );
        expect(added.status).toBe(200);
        babul = added.data.customer;
      });

      it("numbers are stored as 01XXXXXXXXX, however they were typed", async () => {
        expect(amina.phone).toBe("01712345678");
        expect(babul.phone).toBe("01812345678");
        const owner = await staffUser(getContainer(), "owner");
        const updated = await api.post(
          `/admin/customers/${babul.id}`,
          { phone: "8801912345678" },
          { headers: owner.headers, ...ok },
        );
        expect(updated.status).toBe(200);
        expect(updated.data.customer.phone).toBe("01912345678");
        // A number that is not a Bangladesh mobile is kept as typed, not rejected.
        const foreign = await api.post(
          `/admin/customers/${babul.id}`,
          { phone: " +44 20 7946 0000 " },
          { headers: owner.headers, ...ok },
        );
        expect(foreign.data.customer.phone).toBe("+44 20 7946 0000");
        // Cleared, or only spaces: no phone, never "" (issue 1614).
        for (const phone of ["   ", ""]) {
          const cleared = await api.post(
            `/admin/customers/${babul.id}`,
            { phone },
            { headers: owner.headers, ...ok },
          );
          expect(cleared.status).toBe(200);
          expect(cleared.data.customer.phone).toBeNull();
        }
        const blank = await api.post(
          "/admin/customers",
          { email: "chameli@example.test", phone: "  " },
          { headers: owner.headers, ...ok },
        );
        expect(blank.status).toBe(200);
        expect(blank.data.customer.phone).toBeNull();
      });

      it("search finds the customer by local, 880 or +880 form, with or without separators", async () => {
        for (const q of [
          "01712345678",
          "+8801712345678",
          "8801712345678",
          "008801712345678",
          "1712345678",
          "01712-345678",
          "+880 1712 345678",
          "০১৭১২৩৪৫৬৭৮", // Bangla digits
        ]) {
          expect([q, await search(q)]).toEqual([q, ["amina@example.test"]]);
        }
        // Staff-typed number, same story.
        for (const q of ["01812345678", "+8801812345678", "8801812345678", "01812-345678"]) {
          expect([q, await search(q)]).toEqual([q, ["babul@example.test"]]);
        }
      });

      it("partial numbers, names and emails still search; an unknown number finds nobody", async () => {
        expect(await search("0171")).toEqual(["amina@example.test"]);
        expect(await search("+88018")).toEqual(["babul@example.test"]);
        expect(await search("Amina")).toEqual(["amina@example.test"]);
        expect(await search("babul@example")).toEqual(["babul@example.test"]);
        expect(await search("01999999999")).toEqual([]);
        expect(await search("+8801999999999")).toEqual([]);
      });

      it("orders and drafts are found by the same forms of the number (#2058)", async () => {
        const address = (phone: string, first_name: string) => ({ phone, first_name });
        const made = await getContainer()
          .resolve(Modules.ORDER)
          .createOrders([
            { currency_code: "bdt", shipping_address: address("01712345001", "Farida") },
            { currency_code: "bdt", shipping_address: address("01812345002", "Gazi") },
            {
              currency_code: "bdt",
              status: "draft",
              is_draft_order: true,
              shipping_address: address("01712345001", "Farida"),
            } as object, // `is_draft_order` is missing in core's type
          ]);
        // The answer can come in another order than the input.
        const all = await getContainer()
          .resolve(Modules.ORDER)
          .listOrders({ id: made.map((o) => o.id) }, { relations: ["shipping_address"] });
        const gazi = all.find((o) => o.shipping_address?.first_name === "Gazi")!;
        const farida = (draft: boolean) =>
          all.find(
            (o) => o.shipping_address?.first_name === "Farida" && (o.status === "draft") === draft,
          )!;
        const orders = [farida(false), gazi, farida(true)];
        const owner = await staffUser(getContainer(), "owner");
        const find = async (list: "orders" | "draft-orders", q: string) => {
          const res = await api.get(`/admin/${list}?q=${encodeURIComponent(q)}`, {
            headers: owner.headers,
            ...ok,
          });
          expect(res.status).toBe(200);
          const rows = (res.data.orders ?? res.data.draft_orders) as { id: string }[];
          return rows.map((o) => orders.findIndex((order) => order.id === o.id));
        };
        for (const q of [
          "01712345001",
          "+8801712345001",
          "8801712345001",
          "01712-345001",
          "+880 1712 345001",
          "+88017123",
          "Farida",
        ]) {
          expect([q, await find("orders", q)]).toEqual([q, [0]]);
          expect([q, await find("draft-orders", q)]).toEqual([q, [2]]);
        }
        expect(await find("orders", "+8801999999999")).toEqual([]);
        expect(await find("orders", String(orders[1]!.display_id))).toContain(1);
      });

      it("an export takes the same forms of the number as its list (#2058)", async () => {
        await getContainer()
          .resolve(Modules.ORDER)
          .createOrders([
            { currency_code: "bdt", shipping_address: { phone: "01712345678", city: "Bogura" } },
            { currency_code: "bdt", shipping_address: { phone: "01812345678", city: "Sylhet" } },
          ]);
        const owner = await staffUser(getContainer(), "owner");
        /** What the export wrote into its file: it runs in the background. */
        const files = jest.spyOn(getContainer().resolve(Modules.FILE), "getUploadStream");
        const exported = async (list: "orders" | "customers") => {
          files.mockClear();
          const started = await api.post(
            `/admin/${list}/export?q=${encodeURIComponent("+880 1712-345678")}`,
            {},
            { headers: owner.headers, ...ok },
          );
          expect(started.status).toBe(202);
          for (let i = 0; i < 100 && !files.mock.results[0]; i++) {
            await new Promise((r) => setTimeout(r, 100));
          }
          const { fileKey, promise } = await files.mock.results[0]!.value;
          await promise;
          return (await getContainer().resolve(Modules.FILE).getAsBuffer(fileKey)).toString();
        };
        const orders = await exported("orders");
        expect(orders).toContain("Bogura");
        expect(orders).not.toContain("Sylhet");
        const customers = await exported("customers");
        expect(customers).toContain("amina@example.test");
        expect(customers).not.toContain("babul@example.test");
        files.mockRestore();
      });

      it("list and detail show the phone; staff without customers.view are refused", async () => {
        const list = await api.get("/admin/customers", { headers: staff.headers, ...ok });
        expect(list.status).toBe(200);
        expect((list.data.customers as Customer[]).map((c) => c.phone).sort()).toEqual([
          "01712345678",
          "01812345678",
        ]);
        const detail = await api.get(`/admin/customers/${amina.id}`, {
          headers: staff.headers,
          ...ok,
        });
        expect(detail.status).toBe(200);
        expect(detail.data.customer).toMatchObject({
          email: "amina@example.test",
          phone: "01712345678",
        });

        const writer = await staffUser(getContainer(), "writer");
        expect(
          (await api.get("/admin/customers?q=0171", { headers: writer.headers, ...ok })).status,
        ).toBe(403);
      });
    });
  },
});
