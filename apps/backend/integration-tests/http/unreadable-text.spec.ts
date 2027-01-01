import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import {
  MAX_LEVELS,
  MAX_PARTS,
  TOO_MANY_LEVELS,
  TOO_MANY_PARTS,
  UNREADABLE_TEXT,
} from "../../src/lib/plain-path";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(120 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("texts the database cannot store (issue 2142)", () => {
      let store: Record<string, string>;
      let staff: Record<string, string>;
      const logger = () => getContainer().resolve(ContainerRegistrationKeys.LOGGER);

      beforeEach(async () => {
        resetRateLimits();
        await seedRoles(getContainer());
        store = {
          "x-publishable-api-key": (await seedStore(getContainer(), client!)).publishableKey,
        };
        staff = (await staffUser(getContainer(), "owner")).headers;
      });
      afterEach(() => jest.restoreAllMocks());

      it("a NUL character in the body or the query gives 400, and no error in the log", async () => {
        const error = jest.spyOn(logger(), "error");
        const secret = { email: "nul@example.test", password: `pass\0${Date.now()}` };
        for (const [path, headers, body] of [
          ["/store/contact", store, { name: "Ra\0him", email: "r@example.test", message: "Hello" }],
          ["/store/carts", store, { metadata: { "a\0b": "x" } }],
          ["/admin/customers", staff, { email: "r@example.test", metadata: { deep: ["\0"] } }],
          ["/auth/customer/emailpass/register", {}, secret],
          ["/auth/user/emailpass/register", {}, { ...secret, email: "nul\0@example.test" }],
          ["/auth/user/emailpass", {}, secret],
        ] as const) {
          const res = await api.post(path, body, { headers, ...ok });
          expect([path, res.status, res.data]).toEqual([
            path,
            400,
            { type: "invalid_data", message: UNREADABLE_TEXT },
          ]);
        }
        for (const [path, headers] of [
          ["/store/products", store],
          ["/admin/customers", staff],
        ] as const) {
          const res = await api.get(`${path}?q=a%00b`, { headers, ...ok });
          expect([path, res.status, res.data.message]).toEqual([path, 400, UNREADABLE_TEXT]);
          // The same characters as plain text are fine.
          expect((await api.get(`${path}?q=a%2500b`, { headers, ...ok })).status).toBe(200);
        }
        expect(error).not.toHaveBeenCalled();
      });

      it("a route with its own rule for a field: any other field still gives 400", async () => {
        const typed = { tracking_number: "PA12\u000034", phone: "01712345678" };
        const lookup = (body: object) =>
          api.post("/store/orders/lookup", body, { headers: store, ...ok });
        expect((await lookup(typed)).status).toBe(404);
        const res = await lookup({ ...typed, a_new_field: "a\0b" });
        expect([res.status, res.data.message]).toEqual([400, UNREADABLE_TEXT]);
      });

      it("callbacks are not looked at", async () => {
        const res = await api.post("/hooks/couriers/steadfast", { note: "a\0b" }, ok);
        expect(res.data.message).not.toBe(UNREADABLE_TEXT);
      });

      describe("bodies with many levels", () => {
        /** A body with this many levels, as text: `{"metadata":{"a":{"a":…}}}`. */
        const nested = (levels: number, rest = "") =>
          `{${rest}"metadata":${'{"a":'.repeat(levels - 1)}1${"}".repeat(levels)}`;
        const json = { "content-type": "application/json" };

        it("one level too many gives 400 on every kind of route, and no error in the log", async () => {
          const error = jest.spyOn(logger(), "error");
          for (const [path, headers] of [
            ["/store/carts", store],
            ["/store/contact", store],
            ["/admin/products", staff],
            ["/admin/products/batch", staff],
            ["/auth/customer/emailpass", {}],
            ["/hooks/couriers/steadfast", {}],
            ["/hooks/payment/some-gateway", {}],
          ] as const) {
            for (const levels of [MAX_LEVELS + 1, 2000]) {
              const body = nested(levels);
              const res = await api.post(path, body, { headers: { ...headers, ...json }, ...ok });
              expect([path, res.status, res.data]).toEqual([
                path,
                400,
                { type: "invalid_data", message: TOO_MANY_LEVELS },
              ]);
            }
          }
          expect(error).not.toHaveBeenCalled();
        });

        it("the same for one part too many", async () => {
          const body = (parts: number) => `{"items":[${"1,".repeat(parts - 2)}1]}`;
          for (const [path, headers] of [
            ["/store/contact", store],
            ["/admin/products/batch", staff],
          ] as const) {
            const send = (parts: number) =>
              api.post(path, body(parts), { headers: { ...headers, ...json }, ...ok });
            const res = await send(MAX_PARTS + 1);
            expect([path, res.status, res.data]).toEqual([
              path,
              400,
              { type: "invalid_data", message: TOO_MANY_PARTS },
            ]);
            expect((await send(MAX_PARTS)).data.message).not.toBe(TOO_MANY_PARTS);
          }
        });

        it("up to the limit, and JSON as text in a field, are saved", async () => {
          const headers = { ...staff, ...json };
          const create = (body: string) => api.post("/admin/customers", body, { headers, ...ok });
          const deep = await create(nested(MAX_LEVELS, '"email":"a@example.test",'));
          expect(deep.status).toBe(200);
          const text = nested(1500);
          const flat = await create(
            JSON.stringify({ email: "b@example.test", metadata: { text } }),
          );
          expect([flat.status, flat.data.customer?.metadata]).toEqual([200, { text }]);
        });

        it("form fields and query strings with many levels never fail on our side", async () => {
          const key = `a${"[b]".repeat(1500)}`;
          const form = { "content-type": "application/x-www-form-urlencoded" };
          const res = await api.post("/hooks/couriers/steadfast", `${key}=1`, {
            headers: form,
            ...ok,
          });
          expect(res.status).toBe(400);
          for (const query of [`${key}=1`, `metadata${key.slice(1)}=1`]) {
            const list = await api.get(`/admin/customers?${query}`, { headers: staff, ...ok });
            expect(list.status).toBe(400);
          }
        });
      });

      it("an unexpected error of the database: code and table in the log, a general answer", async () => {
        const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
        await pg.raw(
          `alter table customer add constraint no_rahim check (first_name <> 'Rahim') not valid`,
        );
        try {
          const error = jest.spyOn(logger(), "error").mockReturnValue(undefined as never);
          const res = await api.post(
            "/admin/customers",
            { email: "rahim@example.test", first_name: "Rahim", phone: "01712345678" },
            { headers: staff, ...ok },
          );
          expect([res.status, res.data]).toEqual([
            500,
            {
              code: "unknown_error",
              type: "unknown_error",
              message: "An unknown error occurred.",
            },
          ]);
          const logged = error.mock.calls.flat().map((e) => {
            const { message, stack } = e as unknown as Error;
            return { message, all: `${stack} ${JSON.stringify(e)}` };
          });
          expect(logged.map((l) => l.message)).toEqual([
            'Database error 23514, table customer: new row for relation "customer" violates check constraint "no_rahim"',
          ]);
          expect(logged[0]!.all).not.toMatch(/'Rahim|rahim@|0171234/);
        } finally {
          await pg.raw(`alter table customer drop constraint no_rahim`);
        }
      });
    });
  },
});
