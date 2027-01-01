import {
  errorHandler,
  getHttpResponseFromError,
  type MedusaNextFunction,
  type MedusaRequest,
  type MedusaResponse,
} from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import {
  databaseErrorForLog,
  isInternalText,
  isUnstorableText,
  safeForLog,
} from "./database-error";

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

const withNul = (text: string) => text.includes("\0");
/** Half of a character pair (a cut emoji): it would be saved as U+FFFD. */
const withHalfPair = (text: string) => !text.isWellFormed();

/**
 * Whether a text or a key in the parsed body has a NUL character, or what `bad` looks for. Not
 * recursive: bodies nest.
 */
export function hasNul(body: unknown, bad = withNul): boolean {
  const open = [body];
  while (open.length) {
    const value = open.pop();
    if (typeof value === "string") {
      if (bad(value)) return true;
    } else if (value && typeof value === "object") {
      for (const [key, inner] of Object.entries(value)) {
        if (bad(key)) return true;
        open.push(inner);
      }
    }
  }
  return false;
}

/** Real bodies, callbacks and import files have at most about 10 levels. */
export const MAX_LEVELS = 50;

/** Shown to staff too (বাংলা: admin/lib/sdk.ts). */
export const TOO_MANY_LEVELS = `The data has too many levels inside each other. Use at most ${MAX_LEVELS} levels.`;

/**
 * The fields of every object and the items of every list, counted together. The largest real body,
 * 1,000 products with 50 prices each, has about 156,000; 2 MB of ids has 58,000.
 */
export const MAX_PARTS = 300_000;

/** Shown to staff too (বাংলা: admin/lib/sdk.ts). */
export const TOO_MANY_PARTS = "The data has too many parts. Send fewer at a time.";

/**
 * The message for a body with more than `MAX_LEVELS` objects and lists inside each other, or more
 * than `MAX_PARTS` parts; undefined when it is fine. Stops at the limit. Not recursive.
 */
export function overLimits(body: unknown): string | undefined {
  const isOpen = (value: unknown): value is object => typeof value === "object" && value !== null;
  let level = [body].filter(isOpen);
  let parts = 0;
  for (let depth = 1; level.length; depth++) {
    if (depth > MAX_LEVELS) return TOO_MANY_LEVELS;
    const inside: object[] = [];
    for (const value of level) {
      // Counted before the values are read: for a very large object that is the slow part.
      parts += Array.isArray(value) ? value.length : Object.keys(value).length;
      if (parts > MAX_PARTS) return TOO_MANY_PARTS;
      for (const inner of Array.isArray(value) ? value : Object.values(value)) {
        if (isOpen(inner)) inside.push(inner);
      }
    }
    level = inside;
  }
}

/**
 * Every route, callbacks (`/hooks`) too: a body with very many levels or parts keeps the server
 * busy. Runs before anything else looks into the body. A query string needs no check: it is read
 * to a few levels only.
 */
export function withinLimits(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  const message = overLimits(req.body);
  if (!message) return next();
  res.status(400).json({ type: "invalid_data", message });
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
  // lib/staff/password-policy.ts, staffPasswordRules: its own 400
  { path: /^\/auth\/user\/emailpass\/register\/?$/i, fields: ["email"] },
  // lib/phonepass.ts, findAccount
  { path: /^\/auth\/customer\/phonepass(?:\/reset-password)?\/?$/i, fields: ["identifier"] },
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
 * (`/hooks`) are left as they came: each checks its own sender, some over the raw body. What staff
 * send (`/admin`) has no half of a character pair either, in any field.
 */
export function noNulCharacter(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  const [path, ...query] = (req.originalUrl ?? req.url).split("?");
  if (/^\/hooks\//i.test(path!)) return next();
  const staff = /^\/admin(?:\/|$)/i.test(path!);
  const bad =
    query.join("?").includes("%00") ||
    hasNul(toCheck(path!, req.body)) ||
    (staff && hasNul(req.body, withHalfPair));
  if (!bad) return next();
  res.status(400).json({ type: "invalid_data", message: UNREADABLE_TEXT });
}

const coreErrorHandler = errorHandler();

const GENERAL = {
  code: "unknown_error",
  type: "unknown_error",
  message: "An unknown error occurred.",
};

/**
 * A database error never goes out as it is: its message holds the statement and its values, or
 * names our servers. A text the database cannot store is the caller's mistake (400). Any other
 * error keeps the answer core has for it (our own text, a duplicate, a missing row, a conflict),
 * else a general one (500). The log gets the code, the table and the reason. Returns whether it
 * answered.
 */
function answerDatabaseError(err: unknown, req: MedusaRequest, res: MedusaResponse): boolean {
  const logger = req.scope?.resolve(ContainerRegistrationKeys.LOGGER) ?? console;
  if (isUnstorableText(err)) {
    const route = `${req.method} ${(req.originalUrl ?? req.url).split("?")[0]}`;
    logger.info(`[http] text that cannot be stored at ${route}`);
    res.status(400).json({ type: "invalid_data", message: UNREADABLE_TEXT });
    return true;
  }
  const { statusCode, body } = getHttpResponseFromError(err as Error);
  const internal = isInternalText(body.message);
  const logged = databaseErrorForLog(err) ?? (internal ? (safeForLog(err) as Error) : null);
  if (!logged) return false;
  if (statusCode < 500 && !internal) logger.info(logged.message);
  else logger.error(logged);
  if (internal) res.status(500).json(GENERAL);
  else res.status(statusCode).json(body);
  return true;
}

/**
 * Why something was refused, in words for the person who asked: our own refusals and core's. Null
 * for a failure on our side (the database, a bug): that belongs in the log.
 */
export function refusalText(err: unknown): string | null {
  if (!err || typeof err !== "object" || databaseErrorForLog(err)) return null;
  const { statusCode, body } = getHttpResponseFromError(err as Error);
  return statusCode < 500 && body.message && !isInternalText(body.message) ? body.message : null;
}

/**
 * What staff read on a 409 with Medusa's own general text (issue 2031). The work may already have gone
 * through (a refund, a stock move), so they look first. Bangla: `KNOWN_BN` in admin/lib/sdk.ts.
 */
export const ALREADY_WORKING =
  "Someone else, or the shop itself, is working on this right now. Wait a moment and reload the page. Is it already done? Then do not do it again. If not, try again.";

/** The `code` Medusa sets only where it replaces the message of a conflict by its general text. */
const GENERAL_TEXT = "invalid_state_error";

/**
 * Medusa's error handler, with four additions.
 * - Database errors: see `answerDatabaseError`.
 * - On `/admin` a conflict gets `ALREADY_WORKING` as its message: `type` and `code` stay, and the
 *   original text is logged. Our own 409 sentences stay: a route sends the answer itself, or
 *   throws an error with `status`, `statusCode` and `expose` (StockBusyError in stock-lock.ts). A
 *   MedusaError CONFLICT does not keep its text.
 * - Such an error with a `code` of ours: the answer has that code too (PhotoError).
 * - Medusa looks the route up before our first middleware runs, and fails on a path that does not
 *   decode: that is the caller's mistake, so it gets the same 400 and is not logged as a server
 *   error.
 */
export function handleError(
  err: Parameters<typeof coreErrorHandler>[0],
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
): void {
  if (!hasValidPath(req)) return refuse(res);
  if (/^\/admin\//.test(req.originalUrl ?? req.url)) {
    const { statusCode, body } = getHttpResponseFromError(err);
    if (statusCode === 409 && body.code === GENERAL_TEXT) {
      const { message } = databaseErrorForLog(err) ?? (err as Error);
      req.scope
        ?.resolve(ContainerRegistrationKeys.LOGGER)
        .info(`Error 409 at ${req.path}: ${safeForLog(message)}`);
      res.status(409).json({ ...body, message: ALREADY_WORKING });
      return;
    }
    // Medusa leaves out the code of our own 409 errors.
    const { code, expose } = err as { code?: unknown; expose?: unknown };
    if (statusCode === 409 && expose === true && typeof code === "string") {
      req.scope
        ?.resolve(ContainerRegistrationKeys.LOGGER)
        .info(`Error 409 at ${req.path}: ${body.message}`);
      res.status(409).json({ ...body, code });
      return;
    }
  }
  if (!answerDatabaseError(err, req, res)) coreErrorHandler(err, req, res, next);
}
