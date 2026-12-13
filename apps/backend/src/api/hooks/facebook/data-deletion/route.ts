import { randomBytes } from "node:crypto";
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { Modules } from "@medusajs/framework/utils";
import { recordAuditWithRetry } from "../../../../lib/audit/record";
import { FACEBOOK, parseSignedRequest } from "../../../../modules/auth-facebook/service";

/**
 * POST /hooks/facebook/data-deletion (#920): Meta's "data deletion request callback". Meta
 * posts `signed_request` (form encoded) when a person removes the app or asks for their data to
 * be deleted. After checking the signature with the app secret, the Facebook login is removed
 * (with the name and email Facebook gave us, kept on that login). The customer account and its
 * orders stay: they are the shop's records (privacy policy), and the person can ask the shop to
 * erase the account (Personal data requests). Answers Meta's format: a status page URL and a
 * confirmation code.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const secret = process.env.FACEBOOK_APP_SECRET ?? "";
  if (!secret) {
    res.status(404).json({ type: "not_found", message: "Facebook login is off." });
    return;
  }
  const body = (req.body ?? {}) as { signed_request?: unknown };
  const signed = parseSignedRequest(body.signed_request, secret);
  if (!signed) {
    res.status(400).json({ type: "invalid_data", message: "Invalid signed_request." });
    return;
  }

  const auth = req.scope.resolve(Modules.AUTH);
  const logins = await auth.listProviderIdentities(
    { provider: FACEBOOK, entity_id: signed.user_id },
    { select: ["id", "auth_identity_id"] },
  );
  const customers: string[] = [];
  for (const login of logins) {
    const identity = login.auth_identity_id
      ? await auth.retrieveAuthIdentity(login.auth_identity_id, { select: ["app_metadata"] })
      : null;
    const customer = identity?.app_metadata?.customer_id;
    if (typeof customer === "string" && customer) customers.push(customer);
  }
  if (logins.length) await auth.deleteProviderIdentities(logins.map((l) => l.id));

  const code = randomBytes(8).toString("hex");
  for (const id of customers) {
    // No Facebook id, name or email in the log: the code ties it to Meta's request.
    await recordAuditWithRetry(req.scope, {
      actor: { user_id: null, role: "facebook", ip: req.ip ?? null, user_agent: null },
      action: "customer.facebook_data_deleted",
      entity_type: "customer",
      entity_id: id,
      after: { confirmation_code: code },
    });
  }
  const shop = (process.env.STOREFRONT_URL || "http://localhost:3000").replace(/\/$/, "");
  res.json({
    url: `${shop}/account/facebook/deletion?code=${code}`,
    confirmation_code: code,
  });
}
