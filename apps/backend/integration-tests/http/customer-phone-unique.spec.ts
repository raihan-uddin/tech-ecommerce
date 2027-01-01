import { join } from "node:path";
import { MigrationScriptsMigrator } from "@medusajs/framework/migrations";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, generateJwtToken, Modules } from "@medusajs/framework/utils";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { createPhoneIndex, PHONE_INDEX } from "../../src/lib/customer-phone-index";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

// Issue 2387: one live account per mobile number, in the database.
const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const SCRIPT = join(__dirname, "../../src/migration-scripts");
const NUMBER = "01712345678";

type Raw = { raw(sql: string, bindings?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> };
type Trx = Raw & { commit(): Promise<void>; rollback(): Promise<void> };
type Pg = Raw & { transaction(): Promise<Trx> };

medusaIntegrationTestRunner({
  testSuite: ({ api, getContainer }) => {
    let container: MedusaContainer;
    let store: Record<string, string>;
    const pg = () => container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
    const indexExists = async () =>
      (await pg().raw(`select 1 from pg_indexes where indexname = ?`, [PHONE_INDEX])).rows.length >
      0;
    const customers = () => container.resolve(Modules.CUSTOMER);
    const account = async (email: string, phone: string | null = null) =>
      (await customers().createCustomers({ email, phone, has_account: true })).id;

    /**
     * Another account saves `NUMBER` and has not committed yet, so no guard sees it; `request`
     * then passes its guard and its own write waits on the index. Once it waits, the other save
     * commits, and the index refuses the request's write.
     */
    async function whileAnotherSaves(
      other: string,
      request: () => Promise<{ status: number; data: unknown }>,
    ) {
      const trx = await pg().transaction();
      try {
        await trx.raw(`update customer set phone = ? where id = ?`, [NUMBER, other]);
        const answer = request();
        for (let i = 0; i < 100; i++) {
          const { rows } = await pg().raw(
            `select 1 from pg_stat_activity
              where datname = current_database() and wait_event_type = 'Lock' and state = 'active'`,
          );
          if (rows.length) break;
          await new Promise((r) => setTimeout(r, 100));
        }
        await trx.commit();
        return await answer;
      } catch (e) {
        await trx.rollback().catch(() => undefined);
        throw e;
      }
    }

    function expectPhoneTaken(res: { status: number; data: unknown }) {
      expect(`${res.status} ${JSON.stringify(res.data)}`).toBe(
        `409 ${JSON.stringify({
          type: "conflict",
          code: "phone_taken",
          message: "This mobile number is already registered.",
        })}`,
      );
    }

    beforeEach(async () => {
      container = getContainer();
      resetRateLimits();
      const seeded = await seedStore(container, client!);
      store = { "x-publishable-api-key": seeded.publishableKey };
      await createPhoneIndex(container);
    });

    describe("the migration script (db:migrate)", () => {
      it("is run by the scripts migrator once, and again changes nothing", async () => {
        await pg().raw(`drop index if exists "${PHONE_INDEX}"`);
        const migrator = new MigrationScriptsMigrator({ container });
        await migrator.ensureMigrationsTable();
        await pg().raw(`delete from script_migrations where script_name like '20270102-%'`);
        await seedRoles(container); // the default-role steps in the same folder need the roles
        await migrator.run([SCRIPT]);
        expect(await indexExists()).toBe(true);
        await createPhoneIndex(container);
        expect(await indexExists()).toBe(true);
      });

      it("stops while two live accounts share a number: ids only, nothing changed", async () => {
        await pg().raw(`drop index if exists "${PHONE_INDEX}"`);
        const a = await account("a@example.test", NUMBER);
        const b = await account("b@example.test", NUMBER);
        const error = await createPhoneIndex(container).then(
          () => null,
          (e: Error) => e,
        );
        expect(error?.message).toContain("1 mobile number(s) belong to more than one live account");
        expect(error?.message).toContain([a, b].sort().join(", "));
        expect(error?.message).not.toMatch(/01[3-9]\d{8}/);
        expect(await indexExists()).toBe(false);

        // Decided: one account keeps the number. Now it goes through.
        await customers().updateCustomers(b, { phone: null });
        await createPhoneIndex(container);
        expect(await indexExists()).toBe(true);
      });
    });

    describe("the index", () => {
      it("refuses a second live account with the number, in Medusa's words (pinned for the 409)", async () => {
        await account("a@example.test", NUMBER);
        const error = await account("b@example.test", NUMBER).then(
          () => null,
          (e: Error & { type?: string }) => e,
        );
        expect(error?.type).toBe("invalid_data");
        expect(error?.message).toBe(`Customer with phone: ${NUMBER}, already exists.`);
      });

      it("lets guests, deleted accounts and accounts without a number be", async () => {
        const first = await account("a@example.test", NUMBER);
        const guests = await customers().createCustomers([
          { email: "g1@example.test", phone: NUMBER, has_account: false },
          { email: "g2@example.test", phone: NUMBER, has_account: false },
        ]);
        expect(guests).toHaveLength(2);
        await account("c@example.test", null);
        await account("d@example.test", null);
        await pg().raw(
          `update customer set phone = '' where email in ('c@example.test', 'd@example.test')`,
        );
        // A deleted account's number is free for a new one.
        await customers().softDeleteCustomers([first]);
        await expect(account("e@example.test", NUMBER)).resolves.toMatch(/^cus_/);
      });
    });

    describe("two saves of one number at the same moment: 409 phone_taken, as the guards answer", () => {
      it("staff edit (POST /admin/customers/:id), audited like the guard's refusal", async () => {
        await seedRoles(container);
        const showroom = await staffUser(container, "sales_showroom");
        const a = await account("a@example.test");
        const b = await account("b@example.test");
        const res = await whileAnotherSaves(b, () =>
          api.post(
            `/admin/customers/${a}`,
            { phone: "+880 1712-345678" },
            { headers: showroom.headers, ...ok },
          ),
        );
        expectPhoneTaken(res);
        const [stored] = await customers().listCustomers({ id: a }, { select: ["phone"] });
        expect(stored!.phone).toBeNull();
        const entries = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "customer.phone_edit_refused", entity_id: a });
        expect(entries).toHaveLength(1);
        expect(entries[0]!.after).toEqual({ reason: "phone_taken", fields: ["phone"] });
        expect(JSON.stringify(entries[0])).not.toContain("345678");
      });

      it("an account adding its number (POST /store/customers/me)", async () => {
        const a = await account("a@example.test");
        const b = await account("b@example.test");
        const { authIdentity } = await container
          .resolve(Modules.AUTH)
          .register("emailpass", { body: { email: "a@example.test", password: "camera-1234" } });
        const { http } = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
        const token = generateJwtToken(
          {
            actor_id: a,
            actor_type: "customer",
            auth_identity_id: authIdentity!.id,
            app_metadata: { customer_id: a },
            user_metadata: {},
          },
          { secret: http.jwtSecret, expiresIn: "1h" },
        );
        const res = await whileAnotherSaves(b, () =>
          api.post(
            "/store/customers/me",
            { phone: NUMBER },
            { headers: { ...store, authorization: `Bearer ${token}` }, ...ok },
          ),
        );
        expectPhoneTaken(res);
      });

      it("a phone sign-up making its account (POST /store/customers)", async () => {
        const b = await account("b@example.test");
        const reg = await api.post(
          "/auth/customer/phonepass/register",
          { phone: NUMBER, password: "camera-1234" },
          ok,
        );
        expect(reg.status).toBe(200);
        const res = await whileAnotherSaves(b, () =>
          api.post(
            "/store/customers",
            { first_name: "Rahim" },
            { headers: { ...store, authorization: `Bearer ${reg.data.token}` }, ...ok },
          ),
        );
        expectPhoneTaken(res);
      });
    });
  },
});
