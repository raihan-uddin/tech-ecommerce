import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import {
  openDeletionRequest,
  requestDeletion,
  sendDeletionReceived,
  withdrawDeletion,
} from "../../../../../lib/account-deletion-request";
import {
  checkCurrentPassword,
  CustomerCredentialsError,
} from "../../../../../lib/customer-credentials";
import {
  confirmWithGoogle,
  GoogleCustomerError,
  loginMethods,
} from "../../../../../lib/google-customer";
import { PASSWORD_MAX } from "../../../../../modules/auth-phonepass/policy";

const locale = z.enum(["en", "bn"]).default("en");

/** The current password, or, for an account without one, the code and state Google sent back. */
export const DeletionRequestBody = z.union([
  z.object({ current_password: z.string().min(1).max(PASSWORD_MAX), locale }).strict(),
  z
    .object({
      google: z
        .object({ code: z.string().min(1).max(2048), state: z.string().min(1).max(256) })
        .strict(),
      locale,
    })
    .strict(),
]);

const shown = (request: { created_at: string } | null) =>
  request && { created_at: request.created_at };

/**
 * /store/customers/me/deletion-request (issue 223): the signed-in customer asks the shop to delete
 * their account. Nothing is deleted here: the Owner erases (POST /admin/customers/:id/erase).
 *
 * GET → `{deletion_request: {created_at} | null}`.
 */
export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "no-store");
  const open = await openDeletionRequest(req.scope, req.auth_context.actor_id);
  res.json({ deletion_request: shown(open) });
}

/**
 * POST `{current_password, locale?}` or `{google: {code, state}, locale?}` → 201 with the new
 * request, 200 with the one that is open already (no second email). 401 `wrong_password`; 409
 * `no_password` / `password_required` for the other kind of account; 401 `not_google` and 403
 * `wrong_google` when Google's answer is not good or is another Google account; 409 `erased`.
 */
export async function POST(
  req: AuthenticatedMedusaRequest<z.infer<typeof DeletionRequestBody>>,
  res: MedusaResponse,
) {
  res.setHeader("Cache-Control", "no-store");
  const customerId = req.auth_context.actor_id;
  const body = req.validatedBody;
  const refuse = (status: number, code: string, message = code) =>
    void res.status(status).json({ type: "not_allowed", code, message });
  try {
    if ("current_password" in body) {
      await checkCurrentPassword(req.scope, customerId, body.current_password);
    } else {
      if ((await loginMethods(req.scope, customerId)).password) {
        return refuse(409, "password_required", "Enter your password.");
      }
      await confirmWithGoogle(req.scope, customerId, {
        query: body.google,
        url: req.url,
        headers: req.headers as Record<string, unknown>,
      });
    }
  } catch (err) {
    if (!(err instanceof CustomerCredentialsError || err instanceof GoogleCustomerError)) throw err;
    return refuse(err.status, err.code, err.message);
  }
  const out = await requestDeletion(req.scope, customerId, body.locale);
  if (!out) return refuse(409, "erased", "This account's data is already deleted.");
  res.status(out.created ? 201 : 200).json({ deletion_request: shown(out.request) });
  // The request is saved: the answer does not wait for the emails, and they never throw.
  if (out.created) void sendDeletionReceived(req.scope, customerId, body.locale);
}

/** DELETE: takes the request back. Safe to repeat. */
export async function DELETE(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "no-store");
  await withdrawDeletion(req.scope, req.auth_context.actor_id);
  res.json({ deletion_request: null });
}
