import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { contactLines, fulfilmentType } from "../email/order-emails";
import type { Locale } from "../email/templates";
import {
  exchangeMoneyOf,
  orderExchanges,
  type ExchangeMoney,
  type OrderExchange,
} from "../order-exchange";
import { NoOrderNumberError, placedAt, realOrderNumber } from "../order-number";
import { COD_PROVIDER, SHOWROOM_PROVIDER } from "../seed-store";
import { orderAmounts } from "../settings/schemas";
import { NO_VARIANT } from "../email/order-edit";

/**
 * What one printed invoice shows (#345). Built from the order and from `shop_settings`
 * (`business`) at print time: no business detail is typed into the template. All amounts have
 * their VAT in them (issue 2122, `orderAmounts`).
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
  /** The items as ordered, before any discount; `discount` is all that promotions took off. */
  subtotal: number;
  discount: number;
  /**
   * `discount` as printed (issue 2045): what the code the shopper typed gave, "Coupon (CODE)"
   * (issue 1162), and what came by itself, "Discount" (no code).
   */
  discounts: { code: string | null; amount: number }[];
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
  /** The VAT inside the total, one entry per rate saved on the order; empty = no VAT line. */
  vat: { rate_pct: number; amount: number }[];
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

export type InvoiceOrder = {
  id: string;
  display_id: number;
  created_at: string | Date;
  email?: string | null;
  customer_id?: string | null;
  item_total: number;
  item_discount_total?: number | null;
  shipping_total: number;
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
    original_total?: number | null;
    total: number;
    adjustments?: { code?: string | null; amount?: number | null }[] | null;
    detail?: {
      return_received_quantity?: number | null;
      return_dismissed_quantity?: number | null;
    } | null;
    tax_lines?: { rate?: number; total?: number }[] | null;
    metadata?: Record<string, unknown> | null;
  }[];
  shipping_address?: Record<string, string | null> | null;
  shipping_methods?: {
    shipping_option_id?: string | null;
    tax_lines?: { rate?: number; total?: number }[] | null;
  }[];
  payment_collections?: { payment_sessions?: { provider_id: string }[] }[];
};

export const INVOICE_ORDER_FIELDS = [
  "id",
  "display_id",
  "created_at",
  "email",
  "customer_id",
  "item_total",
  "item_discount_total",
  "shipping_total",
  "credit_line_total",
  "total",
  "promotions.id",
  "promotions.code",
  "promotions.is_automatic",
  "items.id",
  "items.title",
  "items.product_title",
  "items.variant_title",
  "items.variant_sku",
  "items.quantity",
  "items.unit_price",
  "items.original_total",
  "items.total",
  "items.adjustments.code",
  "items.adjustments.promotion_id",
  "items.adjustments.is_tax_inclusive",
  "items.adjustments.amount",
  "items.detail.return_received_quantity",
  "items.detail.return_dismissed_quantity",
  "items.tax_lines.rate",
  "items.tax_lines.total",
  "items.metadata",
  "shipping_address.first_name",
  "shipping_address.last_name",
  "shipping_address.address_1",
  "shipping_address.address_2",
  "shipping_address.city",
  "shipping_address.province",
  "shipping_address.phone",
  "shipping_methods.shipping_option_id",
  "shipping_methods.tax_lines.rate",
  "shipping_methods.tax_lines.total",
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
  locale: Locale,
  exchanges: OrderExchange[] = [],
  money: ExchangeMoney | null = null,
): InvoiceData {
  const a = order.shipping_address ?? {};
  const providers = (order.payment_collections ?? []).flatMap((c) =>
    (c.payment_sessions ?? []).map((s) => s.provider_id),
  );
  const amounts = orderAmounts(order);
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
    items: [...amounts.items]
      .sort((x, y) => x.line.id.localeCompare(y.line.id))
      .map(({ line: i, returned, remaining, ordered }) => ({
        title: [
          i.product_title ?? i.title,
          i.variant_title && !NO_VARIANT.has(i.variant_title) ? i.variant_title : null,
        ]
          .filter(Boolean)
          .join(" · "),
        sku: text(i.variant_sku),
        quantity: Number(i.quantity),
        unit_price: ordered / Number(i.quantity),
        // Before the coupon, like the subtotal: the coupon is its own line.
        total: ordered,
        returned,
        remaining,
        replacement: replacements.has(i.id),
        to_return: toReturn(i.id),
      })),
    subtotal: amounts.subtotal,
    discount: amounts.discount,
    discounts: amounts.discounts,
    returned: amounts.returned,
    adjustment: amounts.adjustment,
    shipping: amounts.delivery,
    payment_fee: amounts.fee,
    vat: amounts.vat,
    total: amounts.total,
    money,
  };
}

const noInvoice = (orders: InvoiceOrder[]) => {
  const times = (locale: Locale) => orders.map((o) => placedAt(o.created_at, locale)).join("; ");
  return (
    `No invoice yet, because there is no order number yet. Order placed: ${times("en")}. / ` +
    `অর্ডার নম্বর এখনো নেই, তাই ইনভয়েসও নেই। অর্ডারের সময়: ${times("bn")}।`
  );
};

/**
 * Invoices for `orderIds`, in that order; an id with no order is left out. `customerId` limits
 * the result to that customer's own orders (store route). 409 when one of them has no number yet
 * (issue 2271): the invoice number is the order number. They are named by the time of the order.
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
  const unnumbered = orders.filter((o) => realOrderNumber(o.display_id) === null);
  if (unnumbered.length) throw new NoOrderNumberError(noInvoice(unnumbered));
  const settings = container.resolve<{ getSetting(key: string): Promise<unknown> }>(
    "shop_settings",
  );
  const business = (await settings.getSetting("business")) as BusinessSetting | null;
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
        locale,
        exchanges.filter((e) => e.order_id === id),
        money.get(id),
      ),
    );
  }
  return invoices;
}
