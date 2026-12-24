import type { MedusaContainer } from "@medusajs/framework/types";
import { safeUrl } from "./email/templates";
import { COURIER_SLUGS } from "./settings/schemas";

/**
 * Manual courier booking (#624): staff book on the courier's portal and enter the courier and
 * tracking number on the shipment. The courier is `fulfillment.metadata.courier` (written by
 * backend's shipment hook from `additional_data.courier`); the tracking number and URL are core
 * fulfilment labels.
 */
const NAMES: Record<string, string> = {
  pathao: "Pathao",
  steadfast: "Steadfast",
  redx: "RedX",
  paperfly: "Paperfly",
  ecourier: "eCourier",
  sundarban: "Sundarban Courier",
};

/**
 * The shop's own people bring the parcel (issue 483): saved in the courier's place, as this code.
 * It has no tracking number. Who carries it may be in `fulfillment.metadata.carried_by` (a name):
 * for staff only, never in a store answer, an email or on the label.
 */
export const OWN_DELIVERY = "own_delivery";
export const isOwnDelivery = (courier: unknown) => courierCode(courier) === OWN_DELIVERY;

type ParcelBooking = {
  status?: string;
  raw_status?: string | null;
  status_at?: string;
  sandbox?: unknown;
};

/**
 * The courier booking (`metadata.courier_booking`) a parcel really went out with. null for one
 * that was cancelled at the courier before the parcel left, by hand or with our own people: it
 * says nothing about this parcel (issue 1882). Cancelled after that, it still counts.
 */
export function parcelBooking(
  f:
    | {
        metadata?: Record<string, unknown> | null;
        shipped_at?: unknown;
        delivered_at?: unknown;
      }
    | null
    | undefined,
): ParcelBooking | null {
  const booking = f?.metadata?.courier_booking as ParcelBooking | null | undefined;
  if (!booking || isOwnDelivery(f?.metadata?.courier)) return null;
  // Staff can mark a parcel delivered that was never marked shipped.
  const left = f?.shipped_at ?? f?.delivered_at;
  const before =
    booking.status === "cancelled" &&
    !!left &&
    !!booking.status_at &&
    new Date(booking.status_at) < new Date(left as string);
  return before ? null : booking;
}

/** The courier list: slugs from the shared settings package, own delivery, and "Other". */
export const COURIERS: readonly { code: string; name: string }[] = [
  ...COURIER_SLUGS.map((code) => ({ code, name: NAMES[code] ?? code })),
  { code: OWN_DELIVERY, name: "Own delivery" },
  { code: "other", name: "Other" },
];

/** Display name for a stored courier (code or name, any case); unknown text is shown as typed. */
export function courierName(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const v = value.trim().toLowerCase();
  const known = COURIERS.find((c) => c.code === v || c.name.toLowerCase() === v);
  return known && known.code !== "other" ? known.name : value.trim();
}

function courierCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  return COURIERS.find((c) => c.code === v || c.name.toLowerCase() === v)?.code ?? null;
}

/**
 * Tracking URL templates per courier code, from `shop_settings` key `couriers`
 * (`{tracking_url_templates: {pathao: "https://…{tracking_number}"}}`). Empty until set in
 * admin: we do not guess courier URLs.
 */
export async function trackingTemplates(
  container: MedusaContainer,
): Promise<Record<string, string>> {
  if (!container.hasRegistration("shop_settings")) return {};
  const value = (await container
    .resolve<{ getSetting(key: string): Promise<unknown> }>("shop_settings")
    .getSetting("couriers")) as { tracking_url_templates?: Record<string, unknown> } | null;
  return Object.fromEntries(
    Object.entries(value?.tracking_url_templates ?? {}).filter(
      (e): e is [string, string] => typeof e[1] === "string",
    ),
  );
}

/**
 * The customer's tracking link: the URL staff entered on the label, otherwise the courier's
 * template with the tracking number filled in. Only http(s) links; null when there is none.
 */
export function trackingLink(
  courier: unknown,
  trackingNumber: string,
  labelUrl: string | null | undefined,
  templates: Record<string, string>,
): string | null {
  const entered = safeUrl(labelUrl);
  if (entered) return entered;
  const code = courierCode(courier);
  const template = code ? templates[code] : undefined;
  if (!template || !trackingNumber) return null;
  return safeUrl(template.replaceAll("{tracking_number}", encodeURIComponent(trackingNumber)));
}
