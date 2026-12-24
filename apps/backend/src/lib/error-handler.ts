import {
  errorHandler,
  type MedusaNextFunction,
  type MedusaRequest,
  type MedusaResponse,
} from "@medusajs/framework/http";

const coreHandler = errorHandler();

/**
 * Medusa's error handler, with one addition: a path the router cannot decode is the caller's
 * mistake, so it answers 400 and is not logged as a server error. The router marks that error
 * with status 400; any other URIError stays a server error.
 */
export function handleError(
  err: Error & { status?: number },
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  if (err.name === "URIError" && err.status === 400) {
    res.status(400).json({ type: "invalid_data", message: "Malformed path" });
    return;
  }
  coreHandler(err, req, res, next);
}
