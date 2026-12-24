import type { CollectionConfig, Endpoint } from "payload";
import {
  CMS_PREVIEW_START,
  LINK_SECONDS,
  signPreview,
  type PreviewCollection,
} from "../lib/cms/preview-core.ts";
import { can } from "./access.ts";

// The CMS half of the draft preview (issue 580; the rules are in lib/cms/preview-core.ts).
// Payload works out the Preview button's address when the edit screen is drawn, which can be long
// before the click, so the button points at an endpoint here that signs a fresh 60-second link
// for the signed-in staff member and sends the browser on to the shop.

const NO_STORE = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

/** `admin.preview`: where the Preview button goes. A document that is not saved yet has none. */
export const previewUrl =
  (collection: PreviewCollection): NonNullable<NonNullable<CollectionConfig["admin"]>["preview"]> =>
  (doc, { locale, req }) =>
    doc?.id
      ? `${req.payload.config.routes.api}/${collection}/${String(doc.id)}/preview-link?locale=${locale === "bn" ? "bn" : "en"}`
      : null;

/** GET /cms/api/<collection>/<id>/preview-link: staff who can see drafts, for a document they can read. */
export function previewLinkEndpoint(collection: PreviewCollection): Endpoint {
  return {
    path: "/:id/preview-link",
    method: "get",
    handler: async (req) => {
      const refuse = (status: number) => new Response(null, { status, headers: NO_STORE });
      if (!req.user || !can(req.user, "content.view")) return refuse(403);
      const doc = await req.payload
        .findByID({
          collection,
          id: String(req.routeParams?.id ?? ""),
          draft: true,
          depth: 0,
          overrideAccess: false,
          disableErrors: true,
          user: req.user,
        })
        .catch(() => null);
      const token =
        doc &&
        signPreview(
          {
            use: "link",
            collection,
            id: String(doc.id),
            locale: req.query?.locale === "bn" ? "bn" : "en",
            by: String(req.user.id),
            exp: Math.floor(Date.now() / 1000) + LINK_SECONDS,
          },
          process.env.PAYLOAD_SECRET,
        );
      if (!token) return refuse(404);
      // The shop's own address. Not set (development): the shop is this same server.
      const shop = (process.env.SITE_URL ?? "").replace(/\/$/, "");
      return new Response(null, {
        status: 303,
        headers: { Location: `${shop}${CMS_PREVIEW_START}?token=${token}`, ...NO_STORE },
      });
    },
  };
}
