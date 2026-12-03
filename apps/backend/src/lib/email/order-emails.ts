import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { COD_PROVIDER, SHOWROOM_PROVIDER } from "../seed-store";
import { readShipment } from "../shipments";
import type { Locale, OrderEmailData, TemplateId } from "./templates";

/**
 * Order emails (#487): builds the template data from an order and queues the email through
 * Medusa's notification module (provider `brevo`). Called from subscribers in the worker, so
 * it never blocks order placement. Each email has an idempotency key: an email that was sent
 * is never sent again; a failed one is retried by the `retry-failed-emails` job.
 */

const ORDER_FIELDS = [
  "id",
  "display_id",
  "email",
  "metadata",
  "subtotal",
  "item_subtotal",
  "shipping_total",
  "total",
  "items.product_title",
  "items.variant_title",
  "items.title",
  "items.quantity",
  "items.total",
  "shipping_address.first_name",
  "shipping_address.last_name",
  "shipping_address.address_1",
  "shipping_address.address_2",
  "shipping_address.city",
  "shipping_address.province",
  "shipping_address.phone",
  "shipping_methods.shipping_option_id",
  "payment_collections.payment_sessions.provider_id",
];

type OrderRow = {
  id: string;
  display_id: number;
  email: string | null;
  metadata: Record<string, unknown> | null;
  item_subtotal: number;
  shipping_total: number;
  total: number;
  items: {
    product_title?: string | null;
    variant_title?: string | null;
    title: string;
    quantity: number;
    total: number;
  }[];
  shipping_address?: Record<string, string | null> | null;
  shipping_methods?: { shipping_option_id?: string | null }[];
  payment_collections?: { payment_sessions?: { provider_id: string }[] }[];
};

/** Store name (Medusa store, editable in admin) and storefront URL (server env). */
async function storeInfo(container: MedusaContainer) {
  const [store] = await container.resolve(Modules.STORE).listStores({}, { take: 1 });
  return {
    name: store?.name ?? "",
    url: (process.env.STOREFRONT_URL || "http://localhost:3000").replace(/\/+$/, ""),
  };
}

export async function fulfilmentType(
  container: MedusaContainer,
  order: Pick<OrderRow, "shipping_methods">,
) {
  const ids = (order.shipping_methods ?? [])
    .map((m) => m.shipping_option_id)
    .filter((id): id is string => !!id);
  if (!ids.length) return "delivery" as const;
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "shipping_option",
    fields: ["service_zone.fulfillment_set.type"],
    filters: { id: ids },
  });
  const types = (data as { service_zone?: { fulfillment_set?: { type?: string } } }[]).map(
    (o) => o.service_zone?.fulfillment_set?.type,
  );
  return types.length && types.every((t) => t === "pickup")
    ? ("pickup" as const)
    : ("delivery" as const);
}

export async function buildOrderEmailData(
  container: MedusaContainer,
  orderId: string,
): Promise<OrderEmailData | null> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: ORDER_FIELDS,
    filters: { id: orderId },
  });
  const order = data[0] as unknown as OrderRow | undefined;
  if (!order?.email) return null;

  const providers = (order.payment_collections ?? []).flatMap((c) =>
    (c.payment_sessions ?? []).map((s) => s.provider_id),
  );
  const a = order.shipping_address ?? {};
  const fulfilment = await fulfilmentType(container, order);
  const name = [a.first_name, a.last_name].filter(Boolean).join(" ") || null;
  return {
    // The storefront stores the shopper's language on the cart (`metadata.locale`); it is
    // copied to the order when the cart completes.
    locale: order.metadata?.locale === "bn" ? "bn" : "en",
    store: await storeInfo(container),
    order: {
      id: order.id,
      display_id: order.display_id,
      email: order.email,
      customer_name: name,
      phone: a.phone ?? null,
      fulfilment,
      pickup_ready: !!order.metadata?.pickup_ready,
      payment: providers.includes(COD_PROVIDER)
        ? "cod"
        : providers.includes(SHOWROOM_PROVIDER)
          ? "showroom"
          : "other",
      items: order.items.map((i) => ({
        title: [
          i.product_title ?? i.title,
          i.variant_title && i.variant_title !== "Default" ? i.variant_title : null,
        ]
          .filter(Boolean)
          .join(" · "),
        quantity: Number(i.quantity),
        total: Number(i.total),
      })),
      subtotal: Number(order.item_subtotal),
      shipping_total: Number(order.shipping_total),
      total: Number(order.total),
      address:
        fulfilment === "delivery"
          ? [a.address_1, a.address_2, a.city, a.province].filter(Boolean).join(", ") || null
          : null,
    },
  };
}

/**
 * Staff "new order" recipients: `shop_settings` key `order_alerts {emails: string[]}` (one source
 * of truth, edited on the settings screen). Empty until that module exists or is filled in.
 */
export async function orderAlertRecipients(container: MedusaContainer): Promise<string[]> {
  if (!container.hasRegistration("shop_settings")) return [];
  const settings = container.resolve<{ getSetting(key: string): Promise<unknown> }>(
    "shop_settings",
  );
  const value = (await settings.getSetting("order_alerts")) as { emails?: unknown } | null;
  return Array.isArray(value?.emails)
    ? value.emails.filter((e): e is string => typeof e === "string" && e.includes("@"))
    : [];
}

/**
 * What a notification row stores: ids only (review B1, PII). The provider rebuilds the email
 * from the order at send time, so no name, phone, address or items sit in the notification table.
 */
export type EmailRef = {
  order_id: string;
  locale: Locale;
  fulfillment_id?: string; // shipped email (#624): courier + tracking read at send time
};

export type QueuedEmail = {
  to: string;
  template: TemplateId;
  ref: EmailRef;
  /** Same key = same email: sent once, retried only while it has failed. */
  idempotency_key: string;
  trigger: string;
};

/** Queues one email. Never throws: a failure is stored on the notification and retried later. */
export async function queueEmail(container: MedusaContainer, email: QueuedEmail) {
  try {
    await container.resolve(Modules.NOTIFICATION).createNotifications({
      to: email.to,
      channel: "email",
      template: email.template,
      data: email.ref,
      idempotency_key: email.idempotency_key,
      trigger_type: email.trigger,
      resource_id: email.ref.order_id,
      resource_type: "order",
    });
  } catch (err) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn(`[email] ${email.idempotency_key} not sent yet, will retry: ${(err as Error).message}`);
  }
}

/** The template data for a stored ref, built from the order now (provider, retry job). */
export async function emailDataFor(
  container: MedusaContainer,
  ref: Partial<EmailRef> | null | undefined,
): Promise<OrderEmailData> {
  if (!ref?.order_id) throw new Error("Email has no order_id");
  const data = await buildOrderEmailData(container, ref.order_id);
  if (!data) throw new Error(`Order ${ref.order_id} has no email address`);
  const locale = ref.locale === "bn" || ref.locale === "en" ? ref.locale : data.locale;
  if (!ref.fulfillment_id) return { ...data, locale };
  const found = await readShipment(container, ref.fulfillment_id);
  if (!found?.shipment.tracking_number) throw new Error("Shipment has no tracking number");
  const { courier, tracking_number, tracking_url } = found.shipment;
  return { ...data, locale, shipment: { courier, tracking_number, tracking_url } };
}
