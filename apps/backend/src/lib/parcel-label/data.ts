import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { normalizeBdMobile } from "../bd-mobile";
import {
  labelBooking,
  PARCEL_COD_FIELDS,
  parcelCod,
  parcelOf,
  parcelReference,
  withCashAnswers,
  type OrderRow,
} from "../courier-api/booking";
import { courierName, isOwnDelivery } from "../couriers";
import type { Locale } from "../email/templates";
import { unsettledOf } from "../payments/unsettled-payments";
import { sellerOf, type BusinessSetting } from "../invoice/data";

/**
 * What one printed parcel label shows (issue 495): one label per packed parcel (fulfilment).
 * The sender comes from `shop_settings.business` at print time, the amount to collect from
 * `parcelCod`.
 */
export type ParcelLabel = {
  fulfillment_id: string;
  sender: { name: string; phone: string | null; address: string | null };
  recipient: { name: string; phone: string; address: string; district: string | null };
  order_number: number;
  /** The order number, with "-n" from the second parcel on: what the courier is given. */
  reference: string;
  parcel: { n: number; count: number };
  /**
   * Cash the courier collects; 0 when paid already or collected with another parcel. null when
   * that is not certain: the label then says to check with the office.
   */
  cod_amount: number | null;
  /** Online money staff must settle first (issue 518): the label warns instead of an amount. */
  unsettled?: number;
  courier: string | null;
  /** The shop's own people bring it: the label says so instead of a courier, and not who. */
  own_delivery: boolean;
  tracking_number: string | null;
  /** What the QR code holds: the tracking number, or the reference before there is one. */
  code: string;
};

type LabelFulfilment = NonNullable<OrderRow["fulfillments"]>[number] & {
  location_id?: string | null;
  labels?: { tracking_number?: string | null }[];
};
export type LabelOrder = Omit<OrderRow, "fulfillments"> & { fulfillments?: LabelFulfilment[] };

export const LABEL_ORDER_FIELDS = [
  ...PARCEL_COD_FIELDS,
  "display_id",
  "shipping_address.first_name",
  "shipping_address.last_name",
  "shipping_address.phone",
  "shipping_address.address_1",
  "shipping_address.address_2",
  "shipping_address.city",
  "shipping_address.province",
  "shipping_address.postal_code",
  "fulfillments.location_id",
  "fulfillments.labels.tracking_number",
];

/** Longest text printed per field: a label is one small page, whatever was typed at checkout. */
export const MAX_TEXT = {
  name: 48,
  phone: 20,
  address: 140,
  district: 40,
  sender: 90,
  courier: 30,
  code: 40,
};

/**
 * Characters that print nothing (issue 1710): zero-width spaces and joiners, and text-direction
 * marks. The two joiners (U+200C, U+200D) stay between Bangla letters, where they choose the
 * form of a conjunct.
 */
const INVISIBLE =
  /[\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069]|(?<![\u0980-\u09ff])[\u200c\u200d]|[\u200c\u200d](?![\u0980-\u09ff])/g;

/** `text` on one line (nothing invisible in it), cut to `max` characters with an ellipsis. */
export function clip(text: string | null | undefined, max: number): string {
  const flat = (text ?? "")
    .replace(INVISIBLE, "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\s]+/g, " ")
    .trim();
  const chars = [...flat];
  return chars.length > max
    ? `${chars
        .slice(0, max - 1)
        .join("")
        .trimEnd()}…`
    : flat;
}

/**
 * The labels of one order's parcels, oldest parcel first. `mine` says whether the staff member
 * may print a parcel packed at that stock location; other parcels are left out.
 */
export function labelsOf(
  order: LabelOrder,
  business: BusinessSetting | null,
  locale: Locale,
  mine: (locationId: string | null) => boolean = () => true,
): ParcelLabel[] {
  const a = order.shipping_address ?? {};
  const seller = sellerOf(business, locale);
  const sender = {
    name: clip(seller.name, MAX_TEXT.name),
    phone: seller.hotline ? clip(seller.hotline, MAX_TEXT.phone) : null,
    address: seller.address ? clip(seller.address, MAX_TEXT.sender) : null,
  };
  return (order.fulfillments ?? [])
    .filter((f) => !f.canceled_at && mine(f.location_id ?? null))
    .map((f) => {
      const { n, count } = parcelOf(order, f);
      const reference = parcelReference(order, f);
      const own = isOwnDelivery(f.metadata?.courier);
      const booking = labelBooking(f);
      // A test booking has no real parcel: its number is never printed.
      const tracking =
        (!booking?.sandbox && booking?.tracking_number) ||
        f.labels?.find((l) => l.tracking_number)?.tracking_number ||
        null;
      return {
        fulfillment_id: f.id,
        sender,
        recipient: {
          name: clip([a.first_name, a.last_name].filter(Boolean).join(" "), MAX_TEXT.name),
          phone: clip(normalizeBdMobile(a.phone ?? "") || a.phone, MAX_TEXT.phone),
          address: clip(
            [a.address_1, a.address_2, a.city, a.province, a.postal_code]
              .filter(Boolean)
              .join(", "),
            MAX_TEXT.address,
          ),
          district: clip(a.city, MAX_TEXT.district) || null,
        },
        order_number: order.display_id,
        reference,
        parcel: { n, count },
        cod_amount: parcelCod(order, f),
        courier: own
          ? null
          : clip(courierName(booking?.courier ?? f.metadata?.courier), MAX_TEXT.courier) || null,
        own_delivery: own,
        tracking_number: tracking ? clip(tracking, MAX_TEXT.code) : null,
        code: clip(tracking || reference, MAX_TEXT.code),
      };
    })
    .sort((x, y) => x.parcel.n - y.parcel.n);
}

/**
 * The ids of the parcels to print: a delivered one is left out while another still has to arrive,
 * for example the replacement of an exchange (issue 2090).
 */
export function parcelsToPrint(order: Pick<LabelOrder, "fulfillments">): Set<string> {
  const parcels = (order.fulfillments ?? []).filter((f) => !f.canceled_at);
  const undelivered = parcels.filter((f) => !f.delivered_at);
  return new Set((undelivered.length ? undelivered : parcels).map((f) => f.id));
}

/**
 * Labels for `orderIds`, in that order. `found`: the ids of the orders that exist; `unpacked`:
 * the numbers of orders with no parcel yet, `elsewhere` of orders whose parcels to print are all
 * packed at a location that is not `mine`.
 */
export async function buildLabels(
  container: MedusaContainer,
  orderIds: string[],
  locale: Locale,
  mine: (locationId: string | null) => boolean,
) {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: LABEL_ORDER_FIELDS,
    filters: { id: orderIds },
  });
  const business = (await container
    .resolve<{ getSetting(key: string): Promise<unknown> }>("shop_settings")
    .getSetting("business")) as BusinessSetting | null;
  const orders = await withCashAnswers(container, data as unknown as LabelOrder[]);
  const byId = new Map(orders.map((o) => [o.id, o]));
  const unsettled = await unsettledOf([...byId.keys()]);
  const labels: ParcelLabel[] = [];
  const unpacked: number[] = [];
  const elsewhere: number[] = [];
  for (const id of orderIds) {
    const order = byId.get(id);
    if (!order) continue;
    const toPrint = parcelsToPrint(order);
    const own = labelsOf(order, business, locale, mine).filter((l) =>
      toPrint.has(l.fulfillment_id),
    );
    if (own.length) labels.push(...own.map((l) => ({ ...l, unsettled: unsettled.get(id) })));
    else if ((order.fulfillments ?? []).some((f) => !f.canceled_at)) {
      elsewhere.push(order.display_id);
    } else unpacked.push(order.display_id);
  }
  return { labels, found: orderIds.filter((id) => byId.has(id)), unpacked, elsewhere };
}
