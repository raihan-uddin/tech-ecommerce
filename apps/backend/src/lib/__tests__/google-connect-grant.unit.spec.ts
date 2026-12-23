import type { MedusaContainer } from "@medusajs/framework/types";
import { checkConnectGrant, GRANT_SECONDS, makeConnectGrant } from "../google-connect-grant";

const scopeWith = (jwtSecret: string) =>
  ({ resolve: () => ({ projectConfig: { http: { jwtSecret } } }) }) as unknown as MedusaContainer;

describe("Google connect grant (issue 1557)", () => {
  const scope = scopeWith("unit-test-secret-one");
  const now = Date.parse("2026-12-23T10:00:00Z");

  it("works for its customer until it expires", () => {
    const grant = makeConnectGrant(scope, "cus_a", now);
    expect(checkConnectGrant(scope, "cus_a", grant, now)).toBe(true);
    expect(checkConnectGrant(scope, "cus_a", grant, now + (GRANT_SECONDS - 1) * 1000)).toBe(true);
    expect(checkConnectGrant(scope, "cus_a", grant, now + GRANT_SECONDS * 1000)).toBe(false);
  });

  it("is refused for another customer, another secret, or when changed", () => {
    const grant = makeConnectGrant(scope, "cus_a", now);
    expect(checkConnectGrant(scope, "cus_b", grant, now)).toBe(false);
    expect(checkConnectGrant(scopeWith("unit-test-secret-two"), "cus_a", grant, now)).toBe(false);
    const [body, sig] = grant.split(".");
    const forged = Buffer.from(JSON.stringify({ c: "cus_b", exp: 9e9 })).toString("base64url");
    expect(checkConnectGrant(scope, "cus_b", `${forged}.${sig}`, now)).toBe(false);
    expect(checkConnectGrant(scope, "cus_a", `${body}.${sig}.x`, now)).toBe(false);
    expect(checkConnectGrant(scope, "cus_a", undefined, now)).toBe(false);
    expect(checkConnectGrant(scope, "cus_a", "e30.forged", now)).toBe(false);
  });
});
