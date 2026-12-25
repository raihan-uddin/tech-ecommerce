import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { contactLines, fulfilmentType, orderCoupon } from "../email/order-emails";
import type { Locale } from "../email/templates";
import {
  exchangeMoneyOf,
  orderExchanges,
  type ExchangeMoney,
  type OrderExchange,
} from "../order-exchange";
import { COD_PROVIDER, SHOWROOM_PROVIDER } from "../seed-store";
import { returnedItems, withoutPaymentFee } from "../settings/schemas";

/**
 * What one printed invoice shows (#345). Built from the order and from `shop_settings`
 * (`business`, `tax`) at print time: no business detail is typed into the template.
 */
export type InvoiceData = {
  seller: {
    name: string;
    legal_name: string | null;
    address: string | null;
    hotline: string | null;
    email: string | null;
    /** Only the ids that are filled in: an empty one is left off the document, not dashed. */
    legal: { id: LegalId; value: string }[];
  };
  /** The order's display number: invoice no. and order no. are the same number. */
  number: number;
  date: string;
  customer: { name: string | null; phone: string | null; email: string | null };
  /** Delivery address, one line; null for store pickup. */
  address: string | null;
  fulfilment: "delivery" | "pickup";
  payment: "cod" | "showroom" | "other";
  items: {
    title: string;
    sku: string | null;
    quantity: number;
    unit_price: number;
    total: number;
    /** Units the shop has received back (issue 2047); `quantity` and `total` are as ordered. */
    returned: number;
    remaining: number;
    /** Sent for another product in an exchange or a claim (issue 2098). */
    replacement: boolean;
    /** Units the customer still has to return for one. */
    to_return: number;
  }[];
  /** The items as ordered, before the coupon; `discount` is what the coupon took off them. */
  subtotal: number;
  discount: number;
  /** The code the shopper typed (issue 1162): "Coupon (CODE)"; null prints "Discount". */
  coupon: string | null;
  /** What the returned items took off the order (issue 2047); 0 without a return. */
  returned: number;
  /**
   * What the shop took off the total beyond the returned items (Medusa's credit lines), such as
   * the delivery charge given back: below 0. Above 0 when it was added to the total; 0 without.
   */
  adjustment: number;
  shipping: number;
  /** The online-payment fee (issue 494), or null when the order has none. */
  payment_fee: { amount: number; percent: number } | null;
  /** null when the shop's VAT rate is 0: the invoice then has no VAT line. */
  vat: { rate_pct: number; amount: number; included: boolean } | null;
  total: number;
  /** After an exchange (issue 2098); null without one, or when our records are not certain. */
  money: ExchangeMoney | null;
};

export type LegalId = "trade_licence" | "tin" | "bin" | "dbid";
const LEGAL_IDS: LegalId[] = ["trade_licence", "tin", "bin", "dbid"];

type L10n = { en?: string; bn?: string } | null | undefined;
export type BusinessSetting = Parameters<typeof contactLines>[0] & {
  trading_name?: L10n;
  legal_name?: string | null;
  short_name?: string | null;
  emails?: { info?: string | null; support?: string | null } | null;
  legal?: Partial<Record<LegalId, string | null>> | null;
};
export type TaxSetting = { vat_rate_pct?: number; prices_include_tax?: boolean } | null;

export type InvoiceOrder = {
  id: string;
  display_id: number;
  created_at: string | Date;
  email?: string | null;
  customer_id?: string | null;
  item_subtotal: number;
  item_discount_total?: number | null;
  shipping_total: number;
  tax_total: number;
  credit_line_total?: number | null;
  total: number;
  promotions?: { code?: string | null; is_automatic?: boolean | null }[] | null;
  items?: {
    id: string;
    title: string;
    product_title?: string | null;
    variant_title?: string | null;
    variant_sku?: string | null;
    quantity: number;
    unit_price: number;
    /** Before the coupon (issue 1162); `total` is after it. */
    subtotal?: number | null;
    total: number;
    adjustments?: { amount?: number | null }[] | null;
    detail?: {
      return_received_quantity?: number | null;
      return_dismissed_quantity?: number | null;
    } | null;
    metadata?: Record<string, unknown> | null;
  }[];
  shipping_address?: Record<string, string | null> | null;
  shipping_methods?: { shipping_option_id?: string | null }[];
  payment_collections?: { payment_sessions?: { provider_id: string }[] }[];
};

export const INVOICE_ORDER_FIELDS = [
  "id",
  "display_id",
  "created_at",
  "email",
  "customer_id",
  "item_subtotal",
  "item_discount_total",
  "shipping_total",
  "tax_total",
  "credit_line_total",
  "total",
  "promotions.code",
  "promotions.is_automatic",
  "items.id",
  "items.title",
  "items.product_title",
  "items.variant_title",
  "items.variant_sku",
  "items.quantity",
  "items.unit_price",
  "items.subtotal",
  "items.total",
  "items.adjustments.amount",
  "items.detail.return_received_quantity",
  "items.detail.return_dismissed_quantity",
  "items.metadata",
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

const text = (v: string | null | undefined) => v?.trim() || null;

/** The seller block in the invoice's language (Bangla falls back to English when empty). */
export function sellerOf(b: BusinessSetting | null, locale: Locale): InvoiceData["seller"] {
  const contact = contactLines(b, locale);
  const name =
    text(b?.trading_name?.[locale]) ??
    text(b?.trading_name?.en) ??
    text(b?.short_name) ??
    text(b?.legal_name) ??
    "";
  const legalName = text(b?.legal_name);
  return {
    name,
    legal_name: legalName !== name ? legalName : null,
    address: contact.address,
    hotline: contact.hotline,
    email: text(b?.emails?.support) ?? text(b?.emails?.info),
    legal: LEGAL_IDS.flatMap((id) => {
      const value = text(b?.legal?.[id]);
      return value ? [{ id, value }] : [];
    }),
  };
}

export function invoiceOf(
  order: InvoiceOrder,
  fulfilment: "delivery" | "pickup",
  business: BusinessSetting | null,
  tax: TaxSetting,
  locale: Locale,
  exchanges: OrderExchange[] = [],
  money: ExchangeMoney | null = null,
): InvoiceData {
  const a = order.shipping_address ?? {};
  const providers = (order.payment_collections ?? []).flatMap((c) =>
    (c.payment_sessions ?? []).map((s) => s.provider_id),
  );
  const rate = Number(tax?.vat_rate_pct ?? 0);
  const { discount, coupon } = orderCoupon(order);
  // The online-payment fee line (issue 494) is a totals line, not a product.
  const { items, fee, percent } = withoutPaymentFee(
    (order.items ?? []).map((i) => ({ ...i, total: Number(i.total) })),
  );
  const back = returnedItems(items);
  const replacements = new Set(exchanges.flatMap((e) => e.replacement.map((i) => i.item_id)));
  const toReturn = (id: string) =>
    exchanges
      .flatMap((e) => e.to_return)
      .filter((i) => i.item_id === id)
      .reduce((n, i) => n + Math.max(0, i.quantity - i.received), 0);
  return {
    seller: sellerOf(business, locale),
    number: order.display_id,
    date: new Date(order.created_at).toISOString(),
    customer: {
      name: [a.first_name, a.last_name].filter(Boolean).join(" ") || null,
      phone: text(a.phone),
      email: text(order.email),
    },
    address:
      fulfilment === "delivery"
        ? [a.address_1, a.address_2, a.city, a.province].filter(Boolean).join(", ") || null
        : null,
    fulfilment,
    payment: providers.includes(COD_PROVIDER)
      ? "cod"
      : providers.includes(SHOWROOM_PROVIDER)
        ? "showroom"
        : "other",
    // By line id (a time-ordered ULID), so an invoice prints its lines in the same order every time.
    items: [...back.items]
      .sort((x, y) => x.line.id.localeCompare(y.line.id))
      .map(({ line: i, returned, remaining, ordered }) => ({
        title: [
          i.product_title ?? i.title,
          i.variant_title && i.variant_title !== "Default" ? i.variant_title : null,
        ]
          .filter(Boolean)
          .join(" · "),
        sku: text(i.variant_sku),
        quantity: Number(i.quantity),
        unit_price: Number(i.unit_price),
        // Before the coupon, like the subtotal: the coupon is its own line.
        total: ordered,
        returned,
        remaining,
        replacement: replacements.has(i.id),
        to_return: toReturn(i.id),
      })),
    subtotal: Number(order.item_subtotal) - fee + back.subtotal,
    discount: discount + back.discount,
    coupon,
    returned: back.total,
    adjustment: 0 - Number(order.credit_line_total ?? 0),
    shipping: Number(order.shipping_total),
    payment_fee: fee > 0 ? { amount: fee, percent } : null,
    vat:
      rate > 0
        ? { rate_pct: rate, amount: Number(order.tax_total), included: !!tax?.prices_include_tax }
        : null,
    total: Number(order.total),
    money,
  };
}

/**
 * Invoices for `orderIds`, in that order; an id with no order is left out. `customerId` limits
 * the result to that customer's own orders (store route).
 */
export async function buildInvoices(
  container: MedusaContainer,
  orderIds: string[],
  locale: Locale,
  customerId?: string,
): Promise<InvoiceData[]> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: INVOICE_ORDER_FIELDS,
    filters: { id: orderIds },
  });
  const orders = (data as unknown as InvoiceOrder[]).filter(
    (o) => customerId === undefined || o.customer_id === customerId,
  );
  const settings = container.resolve<{ getSetting(key: string): Promise<unknown> }>(
    "shop_settings",
  );
  const [business, tax] = (await Promise.all([
    settings.getSetting("business"),
    settings.getSetting("tax"),
  ])) as [BusinessSetting | null, TaxSetting];
  const exchanges = orders.length
    ? await orderExchanges(
        container,
        orders.map((o) => o.id),
      )
    : [];
  const money = await exchangeMoneyOf(container, exchanges);
  const byId = new Map(orders.map((o) => [o.id, o]));
  const invoices: InvoiceData[] = [];
  for (const id of orderIds) {
    const order = byId.get(id);
    if (!order) continue;
    invoices.push(
      invoiceOf(
        order,
        await fulfilmentType(container, order),
        business,
        tax,
        locale,
        exchanges.filter((e) => e.order_id === id),
        money.get(id),
      ),
    );
  }
  return invoices;
}
