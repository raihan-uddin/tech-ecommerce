/** Auth provider id: routes are /auth/customer/phonepass/* (#213). */
export const PHONEPASS = "phonepass";

/** Error code when a mobile number already has a login (409). */
export const PHONE_TAKEN = "phone_taken";

/**
 * On the login (`provider_metadata`) from the moment a reset writes the new password until the
 * work that belongs to it is done (lib/customer-credentials.ts `endOtherSignIns`).
 */
export const RESET_UNFINISHED = "reset_unfinished";

/** The one message for every failed login, so it never tells which part was wrong. */
export const WRONG_CREDENTIALS = "Wrong phone/email or password";

export const PASSWORD_MIN = 10;
/** Upper bound so a huge body cannot make scrypt work for nothing. */
export const PASSWORD_MAX = 128;

/** At least 10 characters including a number. */
export function isStrongPassword(p: unknown): p is string {
  return (
    typeof p === "string" && p.length >= PASSWORD_MIN && p.length <= PASSWORD_MAX && /\d/.test(p)
  );
}
