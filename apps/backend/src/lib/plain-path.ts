import {
  errorHandler,
  type MedusaNextFunction,
  type MedusaRequest,
  type MedusaResponse,
} from "@medusajs/framework/http";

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

/**
 * Medusa's error handler, with one addition. Medusa looks the route up before our first
 * middleware runs, and fails on a path that does not decode: that is the caller's mistake, so it
 * gets the same 400 and is not logged as a server error.
 */
export function handleError(
  err: Parameters<typeof coreErrorHandler>[0],
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  if (hasValidPath(req)) coreErrorHandler(err, req, res, next);
  else refuse(res);
}
