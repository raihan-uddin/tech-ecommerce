import { formatPrice } from "../email/format";
import { personName, withoutAddress } from "../email/typed-text";
import type {
  BackInStockData,
  OrderEmailData,
  PriceDropData,
  ReviewRequestData,
} from "../email/templates";

// A name or number with a web address in it is left out of a message: these words stand for it.
const WORDS = {
  en: { customer: "customer", product: "the product", courier: "the courier", number: "-" },
  bn: { customer: "গ্রাহক", product: "পণ্যটি", courier: "কুরিয়ার", number: "-" },
};
const wordsOf = (locale: string) => WORDS[locale === "bn" ? "bn" : "en"];

/** Variables the order emails can fill. Names outside an event's allow-list are ignored at send. */
export function varsForOrder(data: OrderEmailData): Record<string, string> {
  const words = wordsOf(data.locale);
  return {
    customer_name: personName(data.order.customer_name) ?? words.customer,
    order_no: String(data.order.display_id),
    total: formatPrice(data.order.total),
    store_name: data.store.name,
    // A parcel without a courier's link: the shop's own page that shows where the order is.
    tracking_url:
      data.shipment?.tracking_url ||
      `${data.store.url}${data.locale === "bn" ? "/bn" : ""}/track-order`,
    // Own delivery has no number: before an SMS or push sender is switched on, its "shipped" text
    // needs a wording that is right without {tracking_number} (issue 483).
    courier: data.own_delivery
      ? data.locale === "bn"
        ? "আমাদের নিজস্ব টিম"
        : "our own team"
      : (withoutAddress(data.shipment?.courier) ?? (data.shipment ? words.courier : "")),
    tracking_number:
      withoutAddress(data.shipment?.tracking_number) ?? (data.shipment ? words.number : ""),
  };
}

export function varsForBackInStock(data: BackInStockData): Record<string, string> {
  return {
    customer_name: "",
    product_name: withoutAddress(data.product.title) ?? wordsOf(data.locale).product,
    product_url: data.product.url,
    price: data.product.price == null ? "" : formatPrice(data.product.price),
    store_name: data.store.name,
  };
}

export function varsForPriceDrop(data: PriceDropData): Record<string, string> {
  return {
    customer_name: "",
    product_name: withoutAddress(data.product.title) ?? wordsOf(data.locale).product,
    product_url: data.product.url,
    price: formatPrice(data.product.price),
    alert_price: formatPrice(data.product.target),
    store_name: data.store.name,
  };
}

/** The first product to review stands for the order: one name and one link in a template. */
export function varsForReviewRequest(data: ReviewRequestData): Record<string, string> {
  return {
    customer_name: personName(data.order.customer_name) ?? wordsOf(data.locale).customer,
    order_no: String(data.order.display_id),
    product_name: withoutAddress(data.products[0]?.title) ?? wordsOf(data.locale).product,
    review_url: data.products[0]?.url ?? "",
    store_name: data.store.name,
  };
}
