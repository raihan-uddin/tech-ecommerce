import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { BRAND_MODULE } from "../../src/modules/brand";
import type BrandModuleService from "../../src/modules/brand/service";
import { loadAllClients } from "../helpers/clients";
import { rawRequest } from "../helpers/raw-request";
import { staffUser } from "../helpers/staff";

jest.setTimeout(120 * 1000);

const [client] = loadAllClients();
const MESSAGE = "Request paths must be valid";

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("request paths must be valid", () => {
      let store: Record<string, string>;
      let staff: Record<string, string>;
      const send = (method: string, target: string, headers = {}) =>
        rawRequest(api.defaults.baseURL, method, target, headers);

      beforeEach(async () => {
        await seedRoles(getContainer());
        store = {
          "x-publishable-api-key": (await seedStore(getContainer(), client!)).publishableKey,
        };
        staff = (await staffUser(getContainer(), "owner")).headers;
      });

      it("any other character gives 400, on every kind of route, and no error in the log", async () => {
        const error = jest.spyOn(getContainer().resolve(ContainerRegistrationKeys.LOGGER), "error");
        for (const [method, start, headers] of [
          ["GET", "/store/", store],
          ["GET", "/admin/", staff],
          ["POST", "/auth/customer/", {}],
          ["POST", "/hooks/payment/", {}],
        ] as const) {
          for (const char of ['"', "#", "<", ">", "[", "\\", "]", "^", "`", "{", "|", "}"]) {
            const target = `${start}a${char}b`;
            const res = await send(method, target, headers);
            expect([target, res.status, res.text]).toEqual([
              target,
              400,
              expect.stringContaining(MESSAGE),
            ]);
          }
          // Node's own parser may refuse these before the application sees them.
          for (const bytes of [
            "\t",
            "\x01",
            "\x7f",
            "\xa0",
            "\xe0\xa6\x95",
            "%",
            "%zz",
            "%e0",
            "%00",
          ]) {
            const target = `${start}a${bytes}b`;
            const { status } = await send(method, target, headers);
            expect([target, status]).toEqual([target, 400]);
          }
          const full = await send(method, `http://shop.test${start}ab`, headers);
          expect([start, full.status]).toEqual([start, 400]);
        }
        expect(error).not.toHaveBeenCalled();
        error.mockRestore();
      });

      it("handles, file names and Bangla text work, percent-encoded", async () => {
        const brands = getContainer().resolve<BrandModuleService>(BRAND_MODULE);
        const handles = ["hikvision", "ক্যামেরা", 'a (b) "c" #1.pdf', "a|b[1]"];
        const made = await brands.createBrands(handles.map((handle) => ({ name: handle, handle })));
        for (const brand of made) {
          const path = `/store/brands/${encodeURIComponent(brand.handle)}`;
          for (const target of [path, `${path}/`, `${path}?x=%23`]) {
            const res = await send("GET", target, store);
            expect([target, res.status]).toEqual([target, 200]);
            expect(JSON.parse(res.text).brand.handle).toBe(brand.handle);
          }
          const admin = await send("GET", `/admin/brands/${brand.id}`, staff);
          expect(admin.status).toBe(200);
        }
        // Not found, but asked for: the path itself is fine.
        const none = `/admin/brands/${encodeURIComponent('ক্যামেরা (1) "x" pdf')}`;
        expect((await send("GET", none, staff)).status).toBe(404);
        // A NUL is no text: the database cannot store or look it up.
        for (const target of ["/store/brands/a%00b", "/admin/brands/a%00b"]) {
          const res = await send("GET", target, { ...store, ...staff });
          expect([target, res.status]).toEqual([target, 400]);
        }
        const search = `/store/brands?q=${encodeURIComponent("ক্যামেরা #1")}`;
        expect((await send("GET", search, store)).text).not.toContain(MESSAGE);
      });
    });
  },
});
