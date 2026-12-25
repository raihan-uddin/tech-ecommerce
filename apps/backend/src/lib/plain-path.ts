import {
  errorHandler,
  getHttpResponseFromError,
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

/**
 * What staff read on a 409 with Medusa's own general text (issue 2031). The work may already have gone
 * through (a refund, a stock move), so they look first. Bangla: `KNOWN_BN` in admin/lib/sdk.ts.
 */
export const ALREADY_WORKING =
  "Someone else, or the shop itself, is working on this right now. Wait a moment and reload the page. Is it already done? Then do not do it again. If not, try again.";

/** The `code` Medusa sets only where it replaces the message of a conflict by its general text. */
const GENERAL_TEXT = "invalid_state_error";

/**
 * Medusa's error handler, with two additions.
 * - On `/admin` a conflict gets `ALREADY_WORKING` as its message: `type` and `code` stay, and the
 *   original text is logged. Our own 409 sentences stay: a route sends the answer itself, or
 *   throws an error with `status`, `statusCode` and `expose` (StockBusyError in stock-lock.ts). A
 *   MedusaError CONFLICT does not keep its text.
 * - Medusa looks the route up before our first middleware runs, and fails on a path that does not
 *   decode: that is the caller's mistake, so it gets the same 400 and is not logged as a server
 *   error.
 */
export function handleError(
  err: Parameters<typeof coreErrorHandler>[0],
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  if (!hasValidPath(req)) return refuse(res);
  if (/^\/admin\//.test(req.originalUrl ?? req.url)) {
    const { statusCode, body } = getHttpResponseFromError(err);
    if (statusCode === 409 && body.code === GENERAL_TEXT) {
      req.scope
        ?.resolve(ContainerRegistrationKeys.LOGGER)
        .info(`Error 409 at ${req.path}: ${(err as Error).message}`);
      res.status(409).json({ ...body, message: ALREADY_WORKING });
      return;
    }
  }
  coreErrorHandler(err, req, res, next);
}
