import {
  errorHandler,
  type MedusaNextFunction,
  type MedusaRequest,
  type MedusaResponse,
} from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";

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

const coreErrorHandler = errorHandler();

/** PostgreSQL's words for a text it cannot store: a NUL character, or half a pair in JSON. */
const UNSTORABLE =
  /invalid byte sequence for encoding|unsupported Unicode escape sequence|invalid message format|Unicode (low|high) surrogate/i;

/** A database error starts with the statement, its names quoted: `select "p"."id" from … - why`. */
const isStatement = (message: string, code = "") =>
  /^\s*(select|insert into|update|delete from|with)\s/i.test(message) &&
  // Our own SQL has no quoted names; the database's error code tells it from a normal message.
  // Core has its own answers for 23… (a duplicate, a missing row) and 40….
  (/\s(from|into|set)\s+"/i.test(message) || /^(?!23|40)[0-9A-Z]{5}$/.test(code)) &&
  message.includes(" - ");

/**
 * Why it failed, for the log: without the values in the statement, the statement itself, and the
 * database's "- detail:", which can hold a whole row.
 */
function reasonOf(message: string): string {
  const text = message.replace(/'(?:[^']|'')*'/g, "''").replace(/\s- (detail|hint):[^]*$/i, "");
  const start = text.lastIndexOf(" - ");
  if (start < 0) return "";
  // `invalid input syntax for type uuid: "…"` ends with the value that was sent.
  return text
    .slice(start + 3)
    .replace(/: "[^]*$/, ': "…"')
    .slice(0, 200);
}

/**
 * A database error never goes out as it is: its message holds the statement and its values. A
 * text the database cannot store is the caller's mistake (400), anything else ours (500). The
 * log gets the reason only (`reasonOf`). Returns whether it answered.
 */
function answerDatabaseError(err: unknown, req: MedusaRequest, res: MedusaResponse): boolean {
  const {
    message = "",
    code,
    detail = "",
  } = (err ?? {}) as { message?: string; code?: string; detail?: string };
  const unstorable =
    code === "22021" || code === "22P05" || UNSTORABLE.test(`${message} ${detail}`);
  if (!unstorable && !isStatement(message, code)) return false;
  const logger = req.scope?.resolve(ContainerRegistrationKeys.LOGGER) ?? console;
  const route = `${req.method} ${(req.originalUrl ?? req.url).split("?")[0]}`;
  if (unstorable) {
    logger.info(`[http] text that cannot be stored at ${route}`);
    res
      .status(400)
      .json({ type: "invalid_data", message: "The request has a character that is not allowed" });
  } else {
    logger.error(`[http] database error at ${route}: ${code ?? "-"} ${reasonOf(message)}`);
    res.status(500).json({
      code: "unknown_error",
      type: "unknown_error",
      message: "An unknown error occurred.",
    });
  }
  return true;
}

/**
 * Medusa's error handler, with two additions. Database errors: see `answerDatabaseError`. And
 * Medusa looks the route up before our first
 * middleware runs, and fails on a path that does not decode: that is the caller's mistake, so it
 * gets the same 400 and is not logged as a server error.
 */
export function handleError(
  err: Parameters<typeof coreErrorHandler>[0],
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  if (!hasValidPath(req)) return refuse(res);
  if (!answerDatabaseError(err, req, res)) coreErrorHandler(err, req, res, next);
}
