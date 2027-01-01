import type {
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { PHONE_TAKEN } from "../modules/auth-phonepass/policy";
import { auditActor } from "./audit/actor";
import { recordAuditWithRetry } from "./audit/record";
import { handleError, hasValidPath } from "./plain-path";

// Kept out of lib/plain-path.ts on purpose: the admin UI's build (src/admin tsconfig) imports
// plain-path, and the audit imports here reach module services it cannot compile (issue 2387).

/**
 * Medusa's words (dbErrorMapper) when the database refuses a second live account with a mobile
 * number: the index of issue 2387 (lib/customer-phone-index.ts). Pinned by
 * integration-tests/http/customer-phone-unique.spec.ts.
 */
const PHONE_CLASH = /^Customer with phone: [^,]*, already exists\.$/;

export function isPhoneClash(err: unknown): boolean {
  const e = err as { type?: unknown; message?: unknown } | null;
  return (
    e?.type === MedusaError.Types.INVALID_DATA &&
    typeof e.message === "string" &&
    PHONE_CLASH.test(e.message)
  );
}

const STAFF_CUSTOMER_EDIT = /^\/admin\/customers\/(cus_[0-9A-Z]+)$/;

/**
 * The guards' own answer (409 `phone_taken`), without the number Medusa's message repeats. Two
 * saves of one number at the same moment both pass the guards; the index refuses the second. A
 * staff edit is audited as the guard audits it (adminPhonepassPhoneGuard).
 */
async function answerPhoneClash(req: MedusaRequest, res: MedusaResponse) {
  const path = (req.originalUrl ?? req.url).split("?")[0]!;
  const staffEdit = req.method === "POST" ? STAFF_CUSTOMER_EDIT.exec(path) : null;
  req.scope
    ?.resolve(ContainerRegistrationKeys.LOGGER)
    .info(`[customers] a mobile number another account has was refused at ${req.method} ${path}`);
  if (staffEdit) {
    await recordAuditWithRetry(req.scope, {
      actor: auditActor(req),
      action: "customer.phone_edit_refused",
      entity_type: "customer",
      entity_id: staffEdit[1]!,
      after: { reason: PHONE_TAKEN, fields: ["phone"] },
    });
  }
  res.status(409).json({
    type: "conflict",
    code: PHONE_TAKEN,
    message: "This mobile number is already registered.",
  });
}

/** The app's error handler: a mobile-number clash first, then `handleError` (lib/plain-path.ts). */
export function handleErrorWithPhoneClash(
  err: Parameters<typeof handleError>[0],
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
): void {
  if (hasValidPath(req) && isPhoneClash(err)) {
    return void answerPhoneClash(req, res).catch((e) => handleError(e, req, res, next));
  }
  handleError(err, req, res, next);
}
