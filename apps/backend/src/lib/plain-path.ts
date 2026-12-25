import {
  errorHandler,
  getHttpResponseFromError,
  type MedusaNextFunction,
  type MedusaRequest,
  type MedusaResponse,
} from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { databaseErrorForLog } from "./database-error";

/**
 * Auth and webhook paths must be plain: every segment is a fixed word, a provider name or a
 * Medusa id, none of which needs percent-encoding. Any other path is not found. The query string
 * (e.g. Google's `code` and `state`) is not checked. Do not mount this on routes whose path can
 * hold a product handle, a file name or a search term.
 */
export function plainPathOnly(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  if ((req.originalUrl ?? req.url).split("?")[0]!.includes("%")) {
    res.status(404).json({ type: "not_found", message: "Not found" });
    return;
  }
  next();
}

/** What RFC 3986 allows in a path: its unreserved and delimiter characters, and `%XX`. */
const VALID_PATH = /^\/(?:[\w\-.~!$&'()*+,;=:@/]|%[\da-f]{2})*$/i;

/** The request's own path, before the query string, is written as RFC 3986 allows and decodes. */
export function hasValidPath(req: MedusaRequest): boolean {
  const path = (req.originalUrl ?? req.url).split("?")[0]!;
  if (!VALID_PATH.test(path)) return false;
  try {
    // A NUL character decodes, but the database refuses it.
    return !decodeURIComponent(path).includes("\0");
  } catch {
    return false;
  }
}

const refuse = (res: MedusaResponse) =>
  void res.status(400).json({ type: "invalid_data", message: "Request paths must be valid" });

/**
 * Every route: request paths must be valid. Handles, file names and other text in a path come
 * percent-encoded, as browsers and HTTP clients send them.
 */
export function validPathOnly(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  if (hasValidPath(req)) next();
  else refuse(res);
}

/** Shown to staff too (বাংলা: admin/lib/sdk.ts). */
export const UNREADABLE_TEXT =
  "The text has a character that cannot be saved. Type it again instead of pasting it.";

/** Whether a text or a key in the parsed body has a NUL character. Not recursive: bodies nest. */
export function hasNul(body: unknown): boolean {
  const open = [body];
  while (open.length) {
    const value = open.pop();
    if (typeof value === "string") {
      if (value.includes("\0")) return true;
    } else if (value && typeof value === "object") {
      for (const [key, inner] of Object.entries(value)) {
        if (key.includes("\0")) return true;
        open.push(inner);
      }
    }
  }
  return false;
}

/** Fields whose own route takes the character out, or answers it like any other unknown value. */
const OWN_RULE: { path: RegExp; fields: string[] }[] = [
  // lib/reviews.ts, plainText
  { path: /^\/store\/products\/[^/]+\/reviews\/?$/i, fields: ["title", "text"] },
  { path: /^\/store\/products\/[^/]+\/questions\/?$/i, fields: ["question"] },
  { path: /^\/admin\/reviews\/[^/]+\/?$/i, fields: ["reply"] },
  { path: /^\/admin\/questions\/[^/]+\/?$/i, fields: ["answer"] },
  // lib/return-notice.ts
  { path: /^\/admin\/returns\/[^/]+\/notice\/?$/i, fields: ["message"] },
  // lib/order-tracking.ts, lookupInput: one 404 for whatever cannot match
  { path: /^\/store\/orders\/lookup\/?$/i, fields: ["display_id", "tracking_number", "phone"] },
  // lib/payments/session-data.ts
  { path: /^\/store\/payment-collections\/[^/]+\/payment-sessions\/?$/i, fields: ["data"] },
  // lib/staff/login-lockout.ts, lookupAddress
  { path: /^\/auth\/user\/emailpass\/?$/i, fields: ["email"] },
  { path: /^\/auth\/user\/emailpass\/reset-password\/?$/i, fields: ["identifier"] },
];

/** The body without the fields that its route looks at itself. */
function toCheck(path: string, body: unknown): unknown {
  const own = OWN_RULE.find((rule) => rule.path.test(path));
  if (!own || !body || typeof body !== "object") return body;
  return Object.fromEntries(Object.entries(body).filter(([key]) => !own.fields.includes(key)));
}

/**
 * Every route: no NUL character in the query or the body, because the database takes none. Medusa
 * has parsed the body before this runs. Fields with their own rule keep it (`OWN_RULE`). Callbacks
 * (`/hooks`) are left as they came: each checks its own sender, some over the raw body.
 */
export function noNulCharacter(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  const [path, ...query] = (req.originalUrl ?? req.url).split("?");
  if (/^\/hooks\//i.test(path!)) return next();
  if (!query.join("?").includes("%00") && !hasNul(toCheck(path!, req.body))) return next();
  res.status(400).json({ type: "invalid_data", message: UNREADABLE_TEXT });
}

const coreErrorHandler = errorHandler();

/**
 * What staff read on a 409 with Medusa's own general text (issue 2031). The work may already have gone
 * through (a refund, a stock move), so they look first. Bangla: `KNOWN_BN` in admin/lib/sdk.ts.
 */
export const ALREADY_WORKING =
  "Someone else, or the shop itself, is working on this right now. Wait a moment and reload the page. Is it already done? Then do not do it again. If not, try again.";

/** The `code` Medusa sets only where it replaces the message of a conflict by its general text. */
const GENERAL_TEXT = "invalid_state_error";

/**
 * Medusa's error handler, with three additions.
 * - On `/admin` a conflict gets `ALREADY_WORKING` as its message: `type` and `code` stay, and the
 *   original text is logged. Our own 409 sentences stay: a route sends the answer itself, or
 *   throws an error with `status`, `statusCode` and `expose` (StockBusyError in stock-lock.ts). A
 *   MedusaError CONFLICT does not keep its text.
 * - Medusa looks the route up before our first middleware runs, and fails on a path that does not
 *   decode: that is the caller's mistake, so it gets the same 400 and is not logged as a server
 *   error.
 * - An unexpected error of the database is logged with its code and table only (issue 2142).
 */
export function handleError(
  err: Parameters<typeof coreErrorHandler>[0],
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
): void {
  if (!hasValidPath(req)) return refuse(res);
  const { statusCode, body } = getHttpResponseFromError(err);
  const database = databaseErrorForLog(err);
  const logger = req.scope?.resolve(ContainerRegistrationKeys.LOGGER);
  if (
    statusCode === 409 &&
    body.code === GENERAL_TEXT &&
    /^\/admin\//.test(req.originalUrl ?? req.url)
  ) {
    logger?.info(`Error 409 at ${req.path}: ${(database || (err as Error)).message}`);
    res.status(409).json({ ...body, message: ALREADY_WORKING });
    return;
  }
  if (statusCode < 500 || !database) return void coreErrorHandler(err, req, res, next);
  logger?.error(database);
  res.status(statusCode).json({
    code: "unknown_error",
    type: "unknown_error",
    message: "An unknown error occurred.",
  });
}
