import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import { rateLimit } from "../rate-limit";

/** Both languages, as on the sign-in page: nobody knows the person's language before sign-in. */
export const INVITE_LINK_INVALID =
  "This invite link has expired, was used already or was replaced by a newer one. Open the link in the newest invite email, or ask the person who invited you for a new invite. / এই আমন্ত্রণ লিংকের মেয়াদ শেষ, এটি আগেই ব্যবহার হয়েছে, অথবা এর বদলে নতুন লিংক পাঠানো হয়েছে। সবচেয়ে নতুন আমন্ত্রণ ইমেইলের লিংকটি খুলুন, অথবা যিনি আমন্ত্রণ পাঠিয়েছেন তাঁর কাছে নতুন আমন্ত্রণ চান।";
const TOO_MANY =
  "Too many tries. Wait one hour, then try again. / অনেকবার চেষ্টা করা হয়েছে। এক ঘণ্টা পর আবার চেষ্টা করুন।";

type InviteRequest = MedusaRequest & { staff_invite_id?: string };

/** Without a valid invite: a few an hour per address, whatever the answer. */
const withoutInvite = rateLimit({
  name: "staff-register",
  windowSec: 3600,
  perIp: 5,
  message: TOO_MANY,
});

/**
 * With one: a few per invite and more per address, as several people accept their invites from
 * one office. A password the rules refuse (400) uses up no try.
 */
const withInvite = rateLimit({
  name: "staff-register-invited",
  windowSec: 3600,
  perIp: 60,
  perIdentifier: 10,
  identifiers: (req) => [(req as InviteRequest).staff_invite_id],
  countStatuses: [200, 401],
  message: TOO_MANY,
});

/** The invite `token` opens, when it is still valid and was sent to `email`. */
async function inviteFor(scope: MedusaContainer, token: unknown, email: unknown) {
  if (typeof token !== "string" || typeof email !== "string") return null;
  const invite = await scope
    .resolve(Modules.USER)
    .validateInviteToken(token)
    .catch(() => null);
  if (!invite || invite.accepted) return null;
  return invite.email.toLowerCase() === email.trim().toLowerCase() ? invite : null;
}

/**
 * POST /auth/user/emailpass/register. The invite page sends its token along (`invite_token`, see
 * patches/@medusajs__dashboard): a token that is no longer good, or was sent to another address,
 * is refused here with the reason, before a login is made.
 */
export async function staffRegisterLimit(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const token = body.invite_token;
  delete body.invite_token;
  const invite = await inviteFor(req.scope, token, body.email);
  if (invite) {
    (req as InviteRequest).staff_invite_id = invite.id;
    return withInvite(req, res, next);
  }
  return withoutInvite(req, res, () => {
    if (token === undefined) return next();
    res.status(400).json({ type: "invalid_data", message: INVITE_LINK_INVALID });
  });
}
