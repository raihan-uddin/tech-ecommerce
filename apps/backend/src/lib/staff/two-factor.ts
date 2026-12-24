import type { AuthContext } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { pgOf } from "./login-lockout";

/**
 * What someone whose role requires two-factor authentication still has to do (issue 289): set it
 * up, or sign in once more with a code. Null: nothing.
 */
export type TwoFactorStep = "setup" | "sign_in";

/** The two facts about a sign-in that decide it. */
export type SignIn = Pick<AuthContext, "auth_identity_id" | "mfa_challenge_completed_at">;

export const TWO_FACTOR_MESSAGE: Record<TwoFactorStep, string> = {
  setup: "Your role requires two-factor authentication. Set it up in your profile first.",
  sign_in: "Your role requires two-factor authentication. Sign in again with a code.",
};

/** Medusa's own set-up, for the login of this very sign-in (an indexed read on each request). */
export async function twoFactorStep(
  container: MedusaContainer,
  auth: SignIn,
): Promise<TwoFactorStep | null> {
  const { rows } = await pgOf(container).raw(
    `select 1 from auth_mfa_factor
      where auth_identity_id = ? and status = 'enabled' and deleted_at is null limit 1`,
    [auth.auth_identity_id],
  );
  if (!rows.length) return "setup";
  return auth.mfa_challenge_completed_at ? null : "sign_in";
}

/** The staff accounts that have it set up. */
export async function usersWithTwoFactor(container: MedusaContainer): Promise<Set<string>> {
  const { rows } = await pgOf(container).raw(
    `select distinct ai.app_metadata->>'user_id' as user_id
       from auth_mfa_factor f join auth_identity ai on ai.id = f.auth_identity_id
      where f.status = 'enabled' and f.deleted_at is null and ai.deleted_at is null`,
    [],
  );
  return new Set((rows as { user_id: string | null }[]).flatMap((r) => r.user_id ?? []));
}
