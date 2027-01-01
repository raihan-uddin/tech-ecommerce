import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import {
  META_MAX_AGE_SECONDS,
  MetaEventBody,
  metaConfig,
  metaFailureLine,
  metaServerEvent,
  pinnedSourceUrl,
  purchaseAmounts,
  purchaseEventId,
  sendMetaEvents,
} from "../../../../lib/meta-capi";
import { realOrderNumber } from "../../../../lib/order-number";
import { INTEGRATIONS_MODULE } from "../../../../modules/integrations";
import type IntegrationsModuleService from "../../../../modules/integrations/service";

type OrderRow = {
  display_id: number;
  email?: string | null;
  created_at: string | Date;
  shipping_address?: { phone?: string | null } | null;
} & NonNullable<Parameters<typeof purchaseAmounts>[0]>;

/**
 * POST /store/meta/events (issue 558): the storefront server passes on one Meta Pixel event the
 * shopper's browser just sent, and this sends the server copy to Meta's Conversions API with the
 * same `event_id`, so Meta counts the two as one. Internal: the public API host does not serve it
 * (infra/caddy/Caddyfile); the storefront calls it over the Docker network with the visitor's IP.
 *
 * - Nothing is sent until the `meta` connector has a pixel id and an access token.
 * - The storefront calls only for a visitor who accepted cookies while the banner named Meta, and
 *   must say so (`consent: "granted"`): a body without it is dropped, so a guest who rejected is
 *   never sent, hashed or not.
 * - A purchase must be a real order with its number (issue 2271), placed in the last 7 days, under its own event id. Its value
 *   and products are read from that order, never from the caller. Its email and phone go out as
 *   SHA-256 only; no other event carries either.
 * - The page address sent is the shop's own origin (STOREFRONT_URL) plus the path, without query.
 * - Nothing is stored here, and the answer is always 204: a slow or failing Meta never shows.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    const body = MetaEventBody.safeParse(req.body);
    const cfg = body.success
      ? metaConfig(
          (
            await req.scope
              .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
              .getConfig("meta")
          )?.values,
        )
      : null;
    const sourceUrl = body.success
      ? pinnedSourceUrl(body.data.event_source_url, process.env.STOREFRONT_URL)
      : null;
    if (body.success && cfg && sourceUrl) {
      const now = Math.floor(Date.now() / 1000);
      let ctx: Parameters<typeof metaServerEvent>[1] | null = {
        sourceUrl,
        ip: req.ip,
        eventTime: now,
      };
      if (body.data.event_name === "Purchase") {
        const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "order",
          fields: [
            "display_id",
            "email",
            "created_at",
            "shipping_address.phone",
            "items.product_id",
            "items.quantity",
            "items.unit_price",
            "item_total",
            "items.metadata",
          ],
          filters: { id: body.data.order_id },
        });
        const order = (data as unknown as OrderRow[])[0];
        const placed = order ? Math.floor(new Date(order.created_at).getTime() / 1000) : 0;
        ctx =
          order &&
          realOrderNumber(order.display_id) !== null &&
          body.data.event_id === purchaseEventId(order.display_id) &&
          now - placed <= META_MAX_AGE_SECONDS
            ? {
                sourceUrl,
                ip: req.ip,
                eventTime: placed,
                amounts: purchaseAmounts(order),
                email: order.email,
                phone: order.shipping_address?.phone,
              }
            : null;
      }
      if (ctx) {
        const sent = await sendMetaEvents(cfg, [metaServerEvent(body.data, ctx)]);
        if (!sent.ok) {
          logger.warn(metaFailureLine(body.data.event_name, sent, cfg));
        }
      }
    }
  } catch (err) {
    // Best effort: analytics must never fail a shopper's request.
    logger.warn(`meta-capi: ${err instanceof Error ? err.name : "error"}`);
  }
  res.status(204).end();
}
