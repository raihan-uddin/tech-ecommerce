import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, parseCorsOrigins } from "@medusajs/framework/utils";

/**
 * Staff writes come only from the admin app itself (security review 12 Dec, H1, issue 371).
 *
 * The admin session cookie is `SameSite=Lax`, so a browser sends it on requests from any
 * sub-domain of the shop (same-site), and Medusa parses urlencoded and text bodies on every
 * route. A page on another host could therefore submit a form to the admin as the signed-in
 * staff member. On `/admin/*` and `/auth/user/*`, every method but GET, HEAD and OPTIONS:
 * - 403 when the browser says the request came from another site or sub-domain
 *   (`Sec-Fetch-Site: same-site | cross-site`), or `Origin` is not in `ADMIN_CORS`;
 * - 415 unless the body is JSON, or multipart on the routes below (a form cannot send JSON).
 * Requests without a body type (DELETE, empty POST) pass: Medusa parses no body for them.
 * The admin app is same-origin and sends JSON, so it is not affected.
 */

/** The only admin routes that take `multipart/form-data`: Medusa's file upload, media library, and CSV import. */
export const MULTIPART_ROUTES = ["/admin/uploads", "/admin/media", "/admin/products/import"];

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function refuse(res: MedusaResponse, status: number, message: string) {
  res.status(status).json({ type: "not_allowed", message });
}

/** Whether `origin` is one of the `ADMIN_CORS` entries (exact or `/regex/`, as Medusa's CORS). */
export function originAllowed(origin: string, adminCors: string): boolean {
  return parseCorsOrigins(adminCors).some((o) =>
    o instanceof RegExp ? o.test(origin) : o.trim().replace(/\/$/, "") === origin,
  );
}

export function adminWriteGuard(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  if (SAFE_METHODS.has(req.method)) return next();

  const site = req.get("sec-fetch-site")?.toLowerCase();
  if (site === "same-site" || site === "cross-site") {
    return refuse(res, 403, "Admin changes are accepted only from the admin itself.");
  }
  const origin = req.get("origin");
  if (origin !== undefined) {
    const { adminCors } = req.scope.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig
      .http;
    if (!originAllowed(origin, adminCors)) {
      return refuse(res, 403, "Admin changes are accepted only from the admin itself.");
    }
  }

  const type = req.get("content-type");
  if (type) {
    const mime = type.split(";")[0]!.trim().toLowerCase();
    // Medusa's router ignores case and a trailing slash, so compare the same way.
    const path = (req.originalUrl ?? req.url).split("?")[0]!.toLowerCase().replace(/\/+$/, "");
    const ok =
      mime === "application/json" ||
      (mime === "multipart/form-data" && MULTIPART_ROUTES.includes(path));
    if (!ok) return refuse(res, 415, "Send the request body as JSON.");
  }
  next();
}
