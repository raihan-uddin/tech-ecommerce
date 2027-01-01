import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { MATRIX } from "../../src/lib/rbac/matrix";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

// Issue 2246: the workflow engine's writing routes are not part of the shop. Every role, the
// Owner too, gets 403 with where to go instead; reading the executions stays Owner only.
const ROLES = Object.keys(MATRIX.roles);
const ROOT = join(dirname(require.resolve("@medusajs/medusa")), "api/admin/workflows-executions");

/** Medusa's own writing routes under the engine, as `[method, path]` with made-up ids. */
function writingRoutes(dir = ROOT): [string, string][] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return writingRoutes(full);
    if (name !== "route.js") return [];
    const path = ["/admin/workflows-executions", ...relative(ROOT, dir).split(sep).filter(Boolean)]
      .map((s) => (/^\[.+\]$/.test(s) ? "test_1" : s))
      .join("/");
    return [...readFileSync(full, "utf8").matchAll(/exports\.(POST|PUT|PATCH|DELETE) =/g)].map(
      (m): [string, string] => [m[1]!, path],
    );
  });
}

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("the workflow engine's routes", () => {
      beforeEach(async () => {
        await seedRoles(getContainer());
      });

      const call = (method: string, path: string, headers: Record<string, string>) =>
        api.request({ method, url: path, data: {}, headers, validateStatus: () => true });

      it("every writing route answers 403 for every role, with where to go instead", async () => {
        const routes = writingRoutes();
        expect(routes.length).toBeGreaterThanOrEqual(5);
        // A route a later Medusa may add is refused too.
        routes.push(["POST", "/admin/workflows-executions/test_1/something-new"]);
        for (const role of ROLES) {
          const { headers } = await staffUser(getContainer(), role);
          for (const [method, path] of routes) {
            const res = await call(method, path, headers as Record<string, string>);
            expect([role, method, path, res.status]).toEqual([role, method, path, 403]);
            expect(res.data.message).toMatch(/Do the task on its own page in the admin/);
          }
        }
      });

      it("reading the executions stays as it was: the Owner only", async () => {
        for (const role of ROLES) {
          const { headers } = await staffUser(getContainer(), role);
          const res = await call(
            "GET",
            "/admin/workflows-executions",
            headers as Record<string, string>,
          );
          expect([role, res.status]).toEqual([role, role === "owner" ? 200 : 403]);
        }
      });
    });
  },
});
