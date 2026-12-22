import {
  ChangeEmailBody,
  ChangePasswordBody,
  ConfirmEmailBody,
  hashJti,
  PRIVACY_CUSTOMER_ACTOR,
  signEmailChangeToken,
  verifyEmailChangeToken,
  type EmailChangePayload,
} from "../customer-credentials";

const SECRET = "test-jwt-secret-for-unit-tests";

describe("customer-credentials (issue 789)", () => {
  it("signs and verifies an email-change token and rejects tampered, wrong-secret or expired tokens", () => {
    const now = 1_700_000_000_000;
    const payload: EmailChangePayload = {
      purpose: "email_change",
      customer_id: "cus_123",
      old_email: "old@example.test",
      new_email: "new@example.test",
      locale: "bn",
      jti: "jti_abc",
      exp: Math.floor(now / 1000) + 1800,
    };
    const token = signEmailChangeToken(payload, SECRET);
    expect(verifyEmailChangeToken(token, SECRET, now)).toEqual(payload);
    expect(verifyEmailChangeToken(token, "other-secret", now)).toBeNull();
    expect(verifyEmailChangeToken(`${token}x`, SECRET, now)).toBeNull();
    expect(verifyEmailChangeToken("not-a-token", SECRET, now)).toBeNull();
    expect(verifyEmailChangeToken(token, SECRET, now + 1801 * 1000)).toBeNull();
  });

  it("hashes jti deterministically as 64-char hex", () => {
    const h = hashJti("abc");
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(hashJti("abc")).toBe(h);
    expect(hashJti("abd")).not.toBe(h);
  });

  it("validates strict request bodies", () => {
    expect(
      ChangePasswordBody.safeParse({ current_password: "old", new_password: "short1" }).success,
    ).toBe(false);
    expect(
      ChangePasswordBody.safeParse({
        current_password: "old",
        new_password: "valid-pass1",
        extra: 1,
      }).success,
    ).toBe(false);
    expect(
      ChangePasswordBody.safeParse({ current_password: "old", new_password: "valid-pass1" })
        .success,
    ).toBe(true);

    expect(
      ChangeEmailBody.safeParse({
        current_password: "old",
        new_email: "not-an-email",
      }).success,
    ).toBe(false);
    expect(
      ChangeEmailBody.safeParse({
        current_password: "old",
        new_email: "new@example.test",
        locale: "bn",
      }).success,
    ).toBe(true);

    expect(ConfirmEmailBody.safeParse({ token: "" }).success).toBe(false);
    expect(ConfirmEmailBody.safeParse({ token: "abc.def" }).success).toBe(true);
  });

  it("audit actor carries no IP or user agent (privacy data map)", () => {
    expect(PRIVACY_CUSTOMER_ACTOR).toEqual({
      user_id: null,
      role: "customer",
      ip: null,
      user_agent: null,
    });
  });
});
