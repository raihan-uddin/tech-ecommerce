import type { MedusaContainer } from "@medusajs/framework/types";
import { checkConnectGrant, GRANT_SECONDS, makeConnectGrant } from "../google-connect-grant";

/** A container with the secret and the customer's logins (their provider metadata). */
const scopeWith = (jwtSecret: string, logins: object[] = [{}]) =>
  ({
    resolve: () => ({
      projectConfig: { http: { jwtSecret } },
      raw: async () => ({ rows: logins.map((meta) => ({ meta })) }),
    }),
  }) as unknown as MedusaContainer;

describe("Google connect grant (issue 1557)", () => {
  const scope = scopeWith("unit-test-secret-one");
  const now = Date.parse("2026-12-23T10:00:00Z");

  it("works for its customer until it expires", async () => {
    const grant = makeConnectGrant(scope, "cus_a", now);
    expect(await checkConnectGrant(scope, "cus_a", grant, now)).toBe(true);
    expect(await checkConnectGrant(scope, "cus_a", grant, now + (GRANT_SECONDS - 1) * 1000)).toBe(
      true,
    );
    expect(await checkConnectGrant(scope, "cus_a", grant, now + GRANT_SECONDS * 1000)).toBe(false);
  });

  it("is refused for another customer, another secret, or when changed", async () => {
    const grant = makeConnectGrant(scope, "cus_a", now);
    expect(await checkConnectGrant(scope, "cus_b", grant, now)).toBe(false);
    expect(await checkConnectGrant(scopeWith("unit-test-secret-two"), "cus_a", grant, now)).toBe(
      false,
    );
    const [body, sig] = grant.split(".");
    const forged = Buffer.from(JSON.stringify({ c: "cus_b", exp: 9e9 })).toString("base64url");
    expect(await checkConnectGrant(scope, "cus_b", `${forged}.${sig}`, now)).toBe(false);
    expect(await checkConnectGrant(scope, "cus_a", `${body}.${sig}.x`, now)).toBe(false);
    expect(await checkConnectGrant(scope, "cus_a", undefined, now)).toBe(false);
    expect(await checkConnectGrant(scope, "cus_a", "e30.forged", now)).toBe(false);
  });

  it("ends when the customer has no login left (erased)", async () => {
    const erased = scopeWith("unit-test-secret-one", []);
    const grant = makeConnectGrant(erased, "cus_a", now);
    expect(await checkConnectGrant(erased, "cus_a", grant, now)).toBe(false);
  });

  it("ends when the sign-in details change or every device is signed out; a later one works", async () => {
    const grant = makeConnectGrant(scope, "cus_a", now);
    for (const key of ["password_updated_at", "sessions_revoked_at"]) {
      const at = new Date(now + 2000).toISOString();
      const changed = scopeWith("unit-test-secret-one", [{}, { [key]: at }]);
      expect(await checkConnectGrant(changed, "cus_a", grant, now + 1000)).toBe(false);
      const later = makeConnectGrant(changed, "cus_a", now + 3000);
      expect(await checkConnectGrant(changed, "cus_a", later, now + 3000)).toBe(true);
    }
  });
});
