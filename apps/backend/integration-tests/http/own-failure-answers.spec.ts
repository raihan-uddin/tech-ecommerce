import { randomUUID } from "node:crypto";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { ROW_NOT_SAVED } from "../../src/lib/spec-import";
import { ATTRIBUTE_MODULE } from "../../src/modules/attribute";
import type AttributeModuleService from "../../src/modules/attribute/service";
import { loadAllClients } from "../helpers/clients";
import { CUSTOMER_PASSWORD, newCustomer } from "../helpers/customer";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const PASSWORD = `Pw-${randomUUID()}`;
const NO_DATABASE = "connect ECONNREFUSED 127.0.0.1:5432";
const GENERAL = "An unknown error occurred.";

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("a failure on our side gets a general answer (issue 2142)", () => {
      const errors: string[] = [];

      beforeEach(async () => {
        resetRateLimits();
        await seedRoles(getContainer());
        errors.length = 0;
        const logger = getContainer().resolve(ContainerRegistrationKeys.LOGGER);
        jest.spyOn(logger, "error").mockImplementation(((e: unknown) => {
          errors.push(e instanceof Error ? e.message : String((e as Error)?.message ?? e));
        }) as never);
      });
      afterEach(() => jest.restoreAllMocks());

      /** Medusa's auth module gives only the message of an error to its route. */
      const withoutDatabase = async (run: () => Promise<{ status: number; data: unknown }>) => {
        const auth = jest
          .spyOn(getContainer().resolve(Modules.AUTH), "authenticate")
          .mockResolvedValue({ success: false, error: NO_DATABASE });
        try {
          for (let i = 0; i < 6; i++) {
            const res = await run();
            expect([res.status, (res.data as Error).message]).toEqual([500, GENERAL]);
          }
          expect(auth).toHaveBeenCalledTimes(6);
        } finally {
          auth.mockRestore();
        }
        expect(errors).toEqual(Array(6).fill(NO_DATABASE));
      };

      it("staff sign-in: not a wrong password, and not counted as one", async () => {
        const email = "own-failure@shop.test";
        const login = (password: string) =>
          api.post("/auth/user/emailpass", { email, password }, ok);
        const made = await api.post("/auth/user/emailpass/register", { email, password: PASSWORD });
        expect(made.status).toBe(200);
        await withoutDatabase(() => login(PASSWORD));
        const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
        const counted = await pg("staff_login_lock").where("failures", ">", 0);
        expect(counted).toEqual([]);
        const wrong = await login(`${PASSWORD}x`);
        expect([wrong.status, wrong.data]).toEqual([
          401,
          { type: "unauthorized", message: "Invalid email or password" },
        ]);
        expect((await login(PASSWORD)).status).toBe(200);
      });

      it("customer sign-in: the same", async () => {
        const headers = {
          "x-publishable-api-key": (await seedStore(getContainer(), client!)).publishableKey,
        };
        const identifier = "own-failure-customer@shop.test";
        await newCustomer(api, headers, identifier);
        const login = (password: string) =>
          api.post("/auth/customer/phonepass", { identifier, password }, ok);
        await withoutDatabase(() => login(CUSTOMER_PASSWORD));
        expect((await login(`${CUSTOMER_PASSWORD}x`)).status).toBe(401);
        expect((await login(CUSTOMER_PASSWORD)).status).toBe(200);
      });

      it("a payment notification: 500, so it is sent again; an unknown provider is still refused", async () => {
        const notify = (provider: string) => api.post(`/hooks/payment/${provider}`, { a: 1 }, ok);
        const refused = await notify("nobody_nobody");
        expect([refused.status, refused.data]).toEqual([
          400,
          "Webhook Error: Payment provider pp_nobody_nobody is not configured",
        ]);
        expect(errors).toEqual([]);
        const payments = getContainer().resolve(Modules.PAYMENT);
        jest
          .spyOn(payments, "listPaymentProviders")
          .mockRejectedValue(new Error(`select "id" from "payment_provider" - ${NO_DATABASE}`));
        const failed = await notify("system_default");
        expect([failed.status, failed.data]).toEqual([
          500,
          { type: "unknown_error", message: GENERAL },
        ]);
        expect(errors).toEqual([
          `[payments] a notification could not be taken: Database error, table payment_provider: ${NO_DATABASE}`,
        ]);

        // Taken by core, which then fails: since Medusa 2.25 it says only "Webhook error".
        jest.restoreAllMocks();
        errors.length = 0;
        const logger = getContainer().resolve(ContainerRegistrationKeys.LOGGER);
        jest.spyOn(logger, "error").mockImplementation(((e: unknown) => {
          errors.push(String(e));
        }) as never);
        jest
          .spyOn(getContainer().resolve(Modules.EVENT_BUS), "emit")
          .mockRejectedValue(new Error("Redis is down"));
        const lost = await notify("system_default");
        expect([lost.status, lost.data]).toEqual([
          500,
          { type: "unknown_error", message: GENERAL },
        ]);
        expect(errors).toEqual([
          "Payment webhook error: Redis is down",
          '[payments] a notification could not be taken: see Medusa\'s "Payment webhook error" before this line',
        ]);
      });

      it("a spec import: the line that failed says so, its cause is in the log", async () => {
        const container = getContainer();
        const { headers } = await staffUser(container, "writer");
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: ["cam-a", "cam-b"].map((handle) => ({
              title: handle,
              handle,
              options: [{ title: "Default", values: ["Default"] }],
            })),
          },
        });
        await container
          .resolve<AttributeModuleService>(ATTRIBUTE_MODULE)
          .createAttributes([
            { key: "resolution_mp", label: { en: "Resolution", bn: "রেজোলিউশন" }, type: "number" },
          ]);
        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
        const table = "product_attribute_value";
        await pg.raw(
          `alter table ${table} add constraint own_failure check (product_id <> '${result[0]!.id}') not valid`,
        );
        try {
          const csv = "handle,resolution_mp\ncam-a,4\ncam-b,2";
          const res = await api.post("/admin/spec-import", { csv }, { headers, ...ok });
          expect([res.status, res.data.updated, res.data.errors]).toEqual([
            200,
            1,
            [{ line: 2, ref: "cam-a", error: ROW_NOT_SAVED }],
          ]);
          expect(errors.join()).toContain("own_failure");
        } finally {
          await pg.raw(`alter table ${table} drop constraint own_failure`);
        }
      });
    });
  },
});
