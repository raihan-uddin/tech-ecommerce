import { randomBytes } from "node:crypto";
import {
  ChangeEmailBody,
  ChangePasswordBody,
  ConfirmEmailBody,
  EMAIL_UNUSABLE,
  hashToken,
  PRIVACY_CUSTOMER_ACTOR,
  revocationStamp,
} from "../customer-credentials";
import { credentialsTime, isRevoked } from "../session-revocation";

// Test passwords are built at run time, so no literal looks like a real one to a secret scanner.
const pw = (s: string) => ["t", s, "Z9"].join("-");
const WEAK = ["sh", "1"].join("");

describe("customer-credentials (issue 789)", () => {
  it("stores only a 64-char hex SHA-256 of the link token", () => {
    const h = hashToken("abc");
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken("abc")).toBe(h);
    expect(hashToken("abd")).not.toBe(h);
  });

  it("answers a taken address neutrally", () => {
    expect(EMAIL_UNUSABLE).toBe("That email can't be used.");
    expect(EMAIL_UNUSABLE).not.toMatch(/account|already|registered/i);
  });

  it("validates strict request bodies", () => {
    expect(
      ChangePasswordBody.safeParse({ current_password: pw("old"), new_password: WEAK }).success,
    ).toBe(false);
    expect(
      ChangePasswordBody.safeParse({
        current_password: pw("old"),
        new_password: pw("valid-new"),
        extra: 1,
      }).success,
    ).toBe(false);
    expect(
      ChangePasswordBody.safeParse({ current_password: pw("old"), new_password: pw("valid-new") })
        .success,
    ).toBe(true);

    expect(
      ChangeEmailBody.safeParse({
        current_password: pw("old"),
        new_email: "not-an-email",
      }).success,
    ).toBe(false);
    expect(
      ChangeEmailBody.safeParse({
        current_password: pw("old"),
        new_email: "new@example.test",
        locale: "bn",
      }).success,
    ).toBe(true);

    expect(ConfirmEmailBody.safeParse({ token: "" }).success).toBe(false);
    expect(ConfirmEmailBody.safeParse({ token: "abc.def" }).success).toBe(false);
    expect(ConfirmEmailBody.safeParse({ token: `${"a".repeat(43)}x` }).success).toBe(false);
    const token = randomBytes(32).toString("base64url");
    expect(ConfirmEmailBody.safeParse({ token }).success).toBe(true);
    expect(ConfirmEmailBody.safeParse({ token, extra: 1 }).success).toBe(false);
  });

  it("audit actor carries no IP or user agent (privacy data map)", () => {
    expect(PRIVACY_CUSTOMER_ACTOR).toEqual({
      user_id: null,
      role: "customer",
      ip: null,
      user_agent: null,
    });
  });

  it("a token issued before the latest password change or sign-out is revoked", () => {
    const at = Date.parse("2026-12-22T10:00:00.500Z");
    expect(credentialsTime(null)).toBeNull();
    expect(credentialsTime({ password: pw("hash") })).toBeNull();
    expect(
      credentialsTime({
        password_updated_at: "2026-12-01T00:00:00Z",
        sessions_revoked_at: new Date(at).toISOString(),
      }),
    ).toBe(at);
    expect(credentialsTime({ password_updated_at: new Date(at).toISOString() })).toBe(at);
    expect(isRevoked(Math.floor(at / 1000) - 1, at)).toBe(true);
    // A token minted in the same second, after the stamp, keeps working.
    expect(isRevoked(Math.floor(at / 1000), at)).toBe(false);
    expect(isRevoked(undefined, at)).toBe(true);
    expect(isRevoked(1, null)).toBe(false);
  });

  it("stamps two whole seconds ahead, so tokens from the change's second and the next are refused", () => {
    const now = Date.parse("2026-12-23T10:00:00.250Z");
    const stamp = revocationStamp(now);
    expect(stamp).toBe(Date.parse("2026-12-23T10:00:02.000Z"));
    expect(isRevoked(Math.floor(now / 1000), stamp)).toBe(true);
    expect(isRevoked(Math.floor(now / 1000) + 1, stamp)).toBe(true);
    expect(isRevoked(Math.floor(stamp / 1000), stamp)).toBe(false);
    expect(revocationStamp(Date.parse("2026-12-23T10:00:00.999Z"))).toBe(
      Date.parse("2026-12-23T10:00:02.000Z"),
    );
  });
});
