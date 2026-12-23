import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import {
  META_MAX_AGE_SECONDS,
  MetaEventBody,
  metaConfig,
  metaServerEvent,
  purchaseEventId,
  sendMetaEvents,
} from "../../../../lib/meta-capi";
import { INTEGRATIONS_MODULE } from "../../../../modules/integrations";
import type IntegrationsModuleService from "../../../../modules/integrations/service";

type OrderRow = {
  display_id: number;
  email?: string | null;
  created_at: string | Date;
  shipping_address?: { phone?: string | null } | null;
};

/**
 * POST /store/meta/events (issue 558): the storefront server passes on one Meta Pixel event the
 * shopper's browser just sent, and this sends the server copy to Meta's Conversions API with the
 * same `event_id`, so Meta counts the two as one. Internal: the public API host does not serve it
 * (infra/caddy/Caddyfile); the storefront calls it over the Docker network with the visitor's IP.
 *
 * - Nothing is sent until the `meta` connector has a pixel id and an access token.
 * - The storefront calls only for a visitor who accepted cookies while the banner named Meta, so
 *   a guest who rejected is never sent, hashed or not.
 * - A purchase must be a real order, placed in the last 7 days, under its own event id. Its email
 *   and phone go out as SHA-256 only; no other event carries either.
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
    if (body.success && cfg) {
      const now = Math.floor(Date.now() / 1000);
      let ctx: Parameters<typeof metaServerEvent>[1] | null = { ip: req.ip, eventTime: now };
      if (body.data.event_name === "Purchase") {
        const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "order",
          fields: ["display_id", "email", "created_at", "shipping_address.phone"],
          filters: { id: body.data.order_id },
        });
        const order = (data as unknown as OrderRow[])[0];
        const placed = order ? Math.floor(new Date(order.created_at).getTime() / 1000) : 0;
        ctx =
          order &&
          body.data.event_id === purchaseEventId(order.display_id) &&
          now - placed <= META_MAX_AGE_SECONDS
            ? {
                ip: req.ip,
                eventTime: placed,
                email: order.email,
                phone: order.shipping_address?.phone,
              }
            : null;
      }
      if (ctx) {
        const sent = await sendMetaEvents(cfg, [metaServerEvent(body.data, ctx)]);
        if (!sent.ok) {
          logger.warn(
            `meta-capi: ${body.data.event_name} not accepted (HTTP ${sent.status}${sent.message ? `: ${sent.message}` : ""})`,
          );
        }
      }
    }
  } catch (err) {
    // Best effort: analytics must never fail a shopper's request.
    logger.warn(`meta-capi: ${err instanceof Error ? err.name : "error"}`);
  }
  res.status(204).end();
}
