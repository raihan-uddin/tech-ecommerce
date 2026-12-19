// Payload's REST API at /cms/api/<collection>… (blank template, issue 1303). Caddy serves it on
// admin.<domain> only, behind Cloudflare Access (in every mode); the shop host answers 404 for /cms*.
// Unless this process serves the CMS and the request came to the CMS host (payload/enabled.ts),
// every method answers 404 and Payload is never initialised.
import config from "@payload-config";
import {
  REST_DELETE,
  REST_GET,
  REST_OPTIONS,
  REST_PATCH,
  REST_POST,
  REST_PUT,
} from "@payloadcms/next/routes";
import { cmsAdminRequest } from "../../../../../payload/enabled.ts";
import { limitCmsAuth } from "../../../../../payload/login-limit.ts";

type Handler = (request: Request, context: { params: Promise<{ slug: string[] }> }) => unknown;

// Sign-in and "Forgot password" are limited before Payload sees them (payload/login-limit.ts),
// on the route Payload acts on (the decoded slug).
function gated(handler: Handler): Handler {
  return async (request, context) => {
    if (!cmsAdminRequest(request.headers)) return new Response(null, { status: 404 });
    const { slug } = await context.params;
    return (await limitCmsAuth(request, slug)) ?? handler(request, context);
  };
}

export const GET = gated(REST_GET(config));
export const POST = gated(REST_POST(config));
export const DELETE = gated(REST_DELETE(config));
export const PATCH = gated(REST_PATCH(config));
export const PUT = gated(REST_PUT(config));
export const OPTIONS = gated(REST_OPTIONS(config));
