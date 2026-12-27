import type {
  AuthContext,
  AuthenticatedMedusaRequest,
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { pgOf } from "./login-lockout";
import { beforeAnswer } from "./login-settings";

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

/**
 * `POST /auth/mfa/recovery-codes`: only the first codes of a setup, within 10 minutes after it was
 * switched on, as the last step of Medusa's own window. Core asks for no code here, so a session
 * left open could otherwise make codes and remove the setup with one. New codes come with a new
 * setup: removing the old one asks for a code from the app. The switch-on time is the stored one, never one the browser sends.
 */
export async function firstRecoveryCodesOnly(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const { rows } = await pgOf(req.scope).raw(
    `select 1 from auth_mfa_factor f
      where f.auth_identity_id = ? and f.status = 'enabled' and f.deleted_at is null
        and f.updated_at > now() - interval '10 minutes'
        and not exists (select 1 from auth_mfa_recovery_code c
          where c.auth_identity_id = f.auth_identity_id and c.deleted_at is null
            and c.created_at >= f.updated_at)`,
    [(req as AuthenticatedMedusaRequest).auth_context?.auth_identity_id ?? null],
  );
  if (rows.length) return next();
  res.status(403).json({
    type: "not_allowed",
    message:
      'No new recovery codes were made: they are shown only once, during setup. To get new ones, press "Disable" under "Two-factor authentication" in your profile, type a code from the app, then set up two-factor authentication again. No phone any more? Ask another Owner to remove the setup.',
  });
}

/**
 * `DELETE /auth/mfa/factors/:id`: core leaves the recovery codes there, and they would work again
 * after a new set-up whose window was closed before its last step. The codes stay while a setup is
 * switched on: core also answers 200, without asking for a code, for one that is off already.
 */
export function oldRecoveryCodesOut(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  beforeAnswer(res, async (body) => {
    if (res.statusCode === 200) {
      await pgOf(req.scope).raw(
        `update auth_mfa_recovery_code set deleted_at = now()
          where auth_identity_id = ? and deleted_at is null
            and not exists (select 1 from auth_mfa_factor f
              where f.auth_identity_id = auth_mfa_recovery_code.auth_identity_id
                and f.status = 'enabled' and f.deleted_at is null)`,
        [(req as AuthenticatedMedusaRequest).auth_context.auth_identity_id],
      );
    }
    return body;
  });
  next();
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
