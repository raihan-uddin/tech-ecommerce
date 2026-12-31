import { randomUUID } from "node:crypto";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";

jest.setTimeout(300 * 1000);

const ok = { validateStatus: () => true };
// Built at run time: a throwaway login for the throwaway test database, never a real secret.
const PW = "sign-out-" + randomUUID();

// The app's own code, not a copy. Loaded at run time: it is an ES module outside this package.
const { endRemoteSession } = jest.requireActual<{
  endRemoteSession: (f: typeof fetch, origin: string, jwt: string, ip: string) => Promise<boolean>;
}>("../../../admin/src/lib/medusa-auth");

// The new admin (apps/admin, issue 375) signs staff out with a bearer token over plain http inside
// the installation. In production the session cookie it needs for that is Secure.
medusaIntegrationTestRunner({
  env: {
    NODE_ENV: "production",
    JWT_SECRET: randomUUID() + randomUUID(),
    COOKIE_SECRET: randomUUID() + randomUUID(),
  },
  testSuite: ({ api, getContainer }) => {
    it("signing out in apps/admin ends the staff session of its token, in production mode", async () => {
      const container = getContainer();
      await seedRoles(container);
      const email = "sign-out@example.com";
      const reg = await api.post("/auth/user/emailpass/register", { email, password: PW }, ok);
      expect(reg.status).toBe(200);
      const claimsOf = (jwt: string) =>
        JSON.parse(Buffer.from(jwt.split(".")[1]!, "base64url").toString()) as {
          sid: string;
          auth_identity_id: string;
        };
      const user = await container.resolve(Modules.USER).createUsers({ email });
      await container.resolve(Modules.AUTH).updateAuthIdentities({
        id: claimsOf(reg.data.token).auth_identity_id,
        app_metadata: { user_id: user.id },
      });
      await container
        .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
        .setUserRole(user.id, "support_readonly");

      const signedIn = await api.post("/auth/user/emailpass", { email, password: PW }, ok);
      expect(signedIn.status).toBe(200);
      const jwt = String(signedIn.data.token);
      const bearer = { headers: { authorization: `Bearer ${jwt}` }, ...ok };
      expect((await api.get("/admin/me/permissions", bearer)).status).toBe(200);
      // The setting under test is on: without the https mark there is no session cookie.
      const plain = await api.post("/auth/session", {}, bearer);
      expect(plain.headers["set-cookie"]).toBeUndefined();

      const origin = new URL(api.defaults.baseURL!).origin;
      expect(await endRemoteSession(fetch, origin, jwt, "198.51.100.20")).toBe(true);

      const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
      const row = await pg("staff_session")
        .where({ id: claimsOf(jwt).sid })
        .first();
      expect(row.end_reason).toBe("signed_out");
      expect((await api.get("/admin/me/permissions", bearer)).status).toBe(401);
    });
  },
});
