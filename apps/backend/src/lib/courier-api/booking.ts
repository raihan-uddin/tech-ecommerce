import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import {
  createOrderShipmentWorkflow,
  markOrderFulfillmentAsDeliveredWorkflow,
} from "@medusajs/medusa/core-flows";
import { INTEGRATIONS_MODULE } from "../../modules/integrations";
import type IntegrationsModuleService from "../../modules/integrations/service";
import { recordAudit, recordAuditWithRetry, type AuditActor } from "../audit/record";
import { normalizeBdMobile } from "../bd-mobile";
import { COURIERS } from "../couriers";
import { COD_PROVIDER } from "../seed-store";
import { pathaoProvider } from "./pathao";
import {
  FINAL_STATUSES,
  type CourierProvider,
  type CourierStatus,
  type Parcel,
  type ProviderFactory,
} from "./provider";
import { steadfastProvider } from "./steadfast";

/** Couriers with an API provider, by courier code (= integrations connector slug). */
export const COURIER_PROVIDERS: Record<string, ProviderFactory> = {
  pathao: pathaoProvider,
  steadfast: steadfastProvider,
};

/**
 * What we know about a parcel booked by API, on `fulfillment.metadata.courier_booking`. Staff
 * only: the store routes drop every metadata key that is not on their allowlist.
 */
export type CourierBooking = {
  courier: string;
  consignment_id: string;
  tracking_number: string;
  status: CourierStatus;
  raw_status: string | null;
  booked_at: string;
  status_at: string;
};

/**
 * The provider for a courier, or null while it is switched off: unknown courier, keys not all
 * saved, or mode "off". Everything in this file does nothing for a courier that is off.
 */
export async function activeProvider(
  container: MedusaContainer,
  courier: string,
): Promise<CourierProvider | null> {
  const factory = Object.hasOwn(COURIER_PROVIDERS, courier) ? COURIER_PROVIDERS[courier]! : null;
  if (!factory) return null;
  const config = await container
    .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
    .getConfig(courier);
  return config && config.values.mode !== "off" ? factory(config.values) : null;
}

/** Codes of the couriers that can be booked by API right now. */
export async function activeCouriers(container: MedusaContainer): Promise<string[]> {
  const codes: string[] = [];
  for (const code of Object.keys(COURIER_PROVIDERS)) {
    if (await activeProvider(container, code)) codes.push(code);
  }
  return codes;
}

type FulfilmentRow = {
  id: string;
  created_at: string | Date;
  shipped_at?: unknown;
  canceled_at?: unknown;
  metadata?: Record<string, unknown> | null;
  items?: { line_item_id?: string | null; quantity: number; title?: string | null }[];
};
type OrderRow = {
  id: string;
  display_id: number;
  shipping_address?: Record<string, string | null> | null;
  fulfillments?: FulfilmentRow[];
  payment_collections?: {
    payments?: {
      amount: unknown;
      provider_id?: string;
      captured_at?: unknown;
      canceled_at?: unknown;
    }[];
  }[];
};

const ORDER_FIELDS = [
  "id",
  "display_id",
  "shipping_address.*",
  "fulfillments.id",
  "fulfillments.created_at",
  "fulfillments.shipped_at",
  "fulfillments.canceled_at",
  "fulfillments.metadata",
  "fulfillments.items.line_item_id",
  "fulfillments.items.quantity",
  "fulfillments.items.title",
  "payment_collections.payments.amount",
  "payment_collections.payments.provider_id",
  "payment_collections.payments.captured_at",
  "payment_collections.payments.canceled_at",
];

const invalid = (message: string) => new MedusaError(MedusaError.Types.INVALID_DATA, message);

export function bookingOf(f: { metadata?: Record<string, unknown> | null }): CourierBooking | null {
  const b = f.metadata?.courier_booking as CourierBooking | undefined;
  return b && typeof b === "object" && typeof b.consignment_id === "string" ? b : null;
}

/**
 * The parcel for one fulfilment, from the order's delivery address. Cash on Delivery money not
 * yet recorded goes on the first parcel booked; later parcels of the same order collect nothing.
 */
export function parcelFor(order: OrderRow, f: FulfilmentRow): Parcel {
  const a = order.shipping_address ?? {};
  const phone = normalizeBdMobile(a.phone ?? "");
  if (!phone) {
    throw invalid("The delivery address has no valid mobile number. Book this parcel by hand.");
  }
  const parcels = (order.fulfillments ?? [])
    .filter((x) => !x.canceled_at)
    .sort((x, y) => +new Date(x.created_at) - +new Date(y.created_at));
  const n = parcels.findIndex((x) => x.id === f.id) + 1;
  const due = (order.payment_collections ?? [])
    .flatMap((c) => c.payments ?? [])
    .filter((p) => p.provider_id === COD_PROVIDER && !p.captured_at && !p.canceled_at)
    .reduce((sum, p) => sum + Number(p.amount), 0);
  const othersBooked = parcels.some((x) => x.id !== f.id && bookingOf(x));
  const items = f.items ?? [];
  return {
    reference: n > 1 ? `${order.display_id}-${n}` : String(order.display_id),
    recipient_name: [a.first_name, a.last_name].filter(Boolean).join(" ").trim(),
    recipient_phone: phone,
    recipient_address: [a.address_1, a.address_2, a.city, a.province, a.postal_code]
      .filter(Boolean)
      .join(", "),
    cod_amount: othersBooked ? 0 : Math.round(due),
    item_quantity: items.reduce((sum, i) => sum + Number(i.quantity), 0) || 1,
    item_description: items.map((i) => `${i.quantity} × ${i.title ?? "item"}`).join(", "),
  };
}

/**
 * Books one packed fulfilment with a courier and marks it shipped with the courier's tracking
 * number: the same result as the manual form (#624), so the shipped email and tracking follow.
 * The booking is saved on the fulfilment before the shipment step, so a second click after a
 * failure there reuses it and never books the parcel twice. Call it under a lock per fulfilment.
 */
export async function bookFulfilment(
  container: MedusaContainer,
  input: { orderId: string; fulfillmentId: string; courier: string; actor: AuditActor },
): Promise<CourierBooking> {
  const provider = await activeProvider(container, input.courier);
  if (!provider) {
    throw invalid("This courier is not set up for booking from here. Book by hand.");
  }
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: ORDER_FIELDS,
    filters: { id: input.orderId },
  });
  const order = data[0] as unknown as OrderRow | undefined;
  const f = order?.fulfillments?.find((x) => x.id === input.fulfillmentId);
  if (!order || !f) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Fulfilment not found");
  if (f.shipped_at || f.canceled_at) throw invalid("This parcel is already shipped or cancelled.");

  let booking = bookingOf(f);
  if (booking && booking.courier !== input.courier) {
    throw invalid(
      `This parcel is already booked (${booking.consignment_id}). Mark it shipped by hand with that tracking number, or cancel it on the courier's website first.`,
    );
  }
  if (!booking) {
    const booked = await provider.book(parcelFor(order, f));
    const now = new Date().toISOString();
    booking = {
      courier: input.courier,
      ...booked,
      status: "packed",
      booked_at: now,
      status_at: now,
    };
    await container.resolve(Modules.FULFILLMENT).updateFulfillment(f.id, {
      metadata: { ...(f.metadata ?? {}), courier_booking: booking },
    });
  }
  // Names and the courier's ids only: no address, phone or keys.
  await recordAudit(container, {
    actor: input.actor,
    action: "courier.book",
    entity_type: "fulfillment",
    entity_id: f.id,
    after: {
      order_id: order.id,
      courier: booking.courier,
      consignment_id: booking.consignment_id,
      tracking_number: booking.tracking_number,
    },
  });
  await createOrderShipmentWorkflow(container).run({
    input: {
      order_id: order.id,
      fulfillment_id: f.id,
      items: (f.items ?? [])
        .filter((i) => !!i.line_item_id)
        .map((i) => ({ id: i.line_item_id!, quantity: Number(i.quantity) })),
      labels: [{ tracking_number: booking.tracking_number, tracking_url: "", label_url: "" }],
      additional_data: {
        courier: COURIERS.find((c) => c.code === booking.courier)?.name ?? booking.courier,
      },
    },
  });
  return booking;
}

const WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_PER_RUN = 200;

/**
 * Asks the couriers for the status of every parcel booked by API that is shipped and not yet
 * delivered (last 30 days), and saves a changed status on the fulfilment. "Delivered" marks the
 * fulfilment delivered, as staff would by hand. A parcel that fails is tried again on the next
 * run. Does nothing while no courier API is switched on. Returns how many statuses changed.
 */
export async function syncCourierStatuses(container: MedusaContainer): Promise<number> {
  const providers = new Map<string, CourierProvider>();
  for (const code of Object.keys(COURIER_PROVIDERS)) {
    const p = await activeProvider(container, code);
    if (p) providers.set(code, p);
  }
  if (!providers.size) return 0;

  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "fulfillment",
    fields: ["id", "metadata", "order.id"],
    filters: {
      shipped_at: { $gte: new Date(Date.now() - WINDOW_MS) },
      delivered_at: null,
      canceled_at: null,
    },
    pagination: { take: MAX_PER_RUN, order: { shipped_at: "ASC" } },
  });
  let changed = 0;
  for (const f of data as unknown as (FulfilmentRow & { order?: { id: string } | null })[]) {
    const booking = bookingOf(f);
    const provider = booking && providers.get(booking.courier);
    if (!booking || !provider || FINAL_STATUSES.includes(booking.status)) continue;
    try {
      const { status, raw_status } = await provider.track(booking.consignment_id);
      const next = status ?? booking.status;
      if (next === booking.status && raw_status === booking.raw_status) continue;
      if (next === "delivered" && f.order?.id) {
        await markOrderFulfillmentAsDeliveredWorkflow(container).run({
          input: { orderId: f.order.id, fulfillmentId: f.id },
        });
        await recordAuditWithRetry(container, {
          actor: { user_id: null, role: null },
          action: "courier.delivered",
          entity_type: "fulfillment",
          entity_id: f.id,
          after: { order_id: f.order.id, courier: booking.courier, raw_status },
          source: "system",
        });
      }
      const current = await container
        .resolve(Modules.FULFILLMENT)
        .retrieveFulfillment(f.id, { select: ["id", "metadata"] });
      await container.resolve(Modules.FULFILLMENT).updateFulfillment(f.id, {
        metadata: {
          ...(current.metadata ?? {}),
          courier_booking: {
            ...booking,
            status: next,
            raw_status,
            status_at: new Date().toISOString(),
          },
        },
      });
      changed++;
    } catch (err) {
      logger.warn(
        `[courier] status check failed: courier=${booking.courier} fulfillment=${f.id} ` +
          `error=${(err as Error).message}`,
      );
    }
  }
  return changed;
}
