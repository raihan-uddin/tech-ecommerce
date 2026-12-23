import { withoutPaymentFee } from "@technova/clients/payment-fee";
import { cookies } from "next/headers";
import { purchaseParams } from "../../../../lib/analytics.ts";
import { clientIp } from "../../../../lib/backend-headers.ts";
import { getStorefrontSettings } from "../../../../lib/data/settings.ts";
import { serverEnv } from "../../../../lib/env.ts";
import { isProductionHost } from "../../../../lib/hosts.ts";
import {
  FB_COOKIE,
  parseRelayBody,
  purchaseEventId,
  type MetaContent,
  type RelayBody,
} from "../../../../lib/meta-pixel.ts";
import { getPlacedOrder } from "../../../../lib/order.ts";
import { site, siteUrl } from "../../../../lib/site.ts";

const MAX_BODY = 8000;

/** A browser's own request from this shop's pages: the Origin is the host that was asked. */
function sameOrigin(request: Request, host: string | null): boolean {
  try {
    return !!host && new URL(request.headers.get("origin") ?? "").host === host;
  } catch {
    return false;
  }
}

/**
 * A purchase is taken from the order itself, found through the httpOnly order cookie, never from
 * the browser's numbers: the same value and items as the confirmation page's GA4 event. Null
 * when there is no such order or the event id is not that order's.
 */
async function purchaseOf(
  body: RelayBody,
): Promise<{ order_id: string; value: number; contents: MetaContent[] } | null> {
  const placed = await getPlacedOrder();
  if (!placed) return null;
  const { items, fee } = withoutPaymentFee(placed.order.items);
  const purchase = purchaseParams(placed.order, { items, fee });
  if (body.id !== purchaseEventId(purchase.transaction_id)) return null;
  return {
    order_id: placed.order.id,
    value: purchase.value,
    contents: purchase.items.map((i) => ({ id: i.item_id, quantity: i.quantity ?? 1 })),
  };
}

/**
 * POST /api/meta/events (issue 558): the browser reports a Meta Pixel event it just sent
 * (AddToCart, InitiateCheckout, Lead, Purchase) and this passes it to the backend, which sends
 * the server copy to Meta's Conversions API with the same event id. Called only by
 * components/analytics/meta.ts, which runs only for a visitor who accepted a banner that named
 * Meta; a body that does not say so is dropped here as well.
 *
 * Nothing is sent off a production domain, from another site's page, or while the shop has no
 * Conversions API token. Passed on: the event, the page address without its query, the
 * visitor's IP address and browser name, and the pixel's own cookies. Best effort: always 204.
 */
export async function POST(request: Request) {
  try {
    const env = serverEnv();
    const host = request.headers.get("host");
    const length = Number(request.headers.get("content-length") ?? "0");
    const userAgent = request.headers.get("user-agent")?.slice(0, 500);
    if (
      env.MEDUSA_PUBLISHABLE_KEY &&
      userAgent &&
      length > 0 &&
      length <= MAX_BODY &&
      isProductionHost(host, site.domains) &&
      sameOrigin(request, host)
    ) {
      const body = parseRelayBody(await request.json());
      if (body && (await getStorefrontSettings())?.analytics?.meta_server_events) {
        const purchase = body.name === "Purchase" ? await purchaseOf(body) : null;
        if (body.name !== "Purchase" || purchase) {
          const jar = await cookies();
          const fb = (name: string) => {
            const v = jar.get(name)?.value;
            return v && FB_COOKIE.test(v) ? v : undefined;
          };
          const [fbp, fbc] = [fb("_fbp"), fb("_fbc")];
          const ip = clientIp(request.headers);
          await fetch(`${env.MEDUSA_BACKEND_URL.replace(/\/$/, "")}/store/meta/events`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-publishable-api-key": env.MEDUSA_PUBLISHABLE_KEY,
              ...(ip ? { "x-forwarded-for": ip } : {}),
            },
            body: JSON.stringify({
              event_name: body.name,
              event_id: body.id,
              event_source_url: `${siteUrl()}${body.path}`,
              user_agent: userAgent,
              ...(fbp ? { fbp } : {}),
              ...(fbc ? { fbc } : {}),
              ...(purchase ?? {
                ...(body.value !== undefined ? { value: body.value } : {}),
                ...(body.contents ? { contents: body.contents } : {}),
              }),
            }),
            cache: "no-store",
            signal: AbortSignal.timeout(8000),
          });
        }
      }
    }
  } catch {
    // Best effort: analytics never fails a shopper's request.
  }
  return new Response(null, { status: 204 });
}
