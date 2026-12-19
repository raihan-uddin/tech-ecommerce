import { formatPrice } from "../email/format";
import type { BackInStockData, OrderEmailData, PriceDropData } from "../email/templates";

/** Variables the order emails can fill. Names outside an event's allow-list are ignored at send. */
export function varsForOrder(data: OrderEmailData): Record<string, string> {
  return {
    customer_name: data.order.customer_name ?? "",
    order_no: String(data.order.display_id),
    total: formatPrice(data.order.total),
    store_name: data.store.name,
    tracking_url: data.shipment?.tracking_url ?? "",
    courier: data.shipment?.courier ?? "",
    tracking_number: data.shipment?.tracking_number ?? "",
  };
}

export function varsForBackInStock(data: BackInStockData): Record<string, string> {
  return {
    customer_name: "",
    product_name: data.product.title,
    product_url: data.product.url,
    price: data.product.price == null ? "" : formatPrice(data.product.price),
    store_name: data.store.name,
  };
}

export function varsForPriceDrop(data: PriceDropData): Record<string, string> {
  return {
    customer_name: "",
    product_name: data.product.title,
    product_url: data.product.url,
    price: formatPrice(data.product.price),
    alert_price: formatPrice(data.product.target),
    store_name: data.store.name,
  };
}
