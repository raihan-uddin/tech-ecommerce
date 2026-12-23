import { formatPrice } from "@technova/ui";
import { fillText, type Placeholders } from "./content-doc.ts";
import { deliveryFees, type DeliverySettings } from "./delivery-zone.ts";

// Home banner copy with live values (issue 1544): a slide or banner, from admin → Home banners or
// client.json, may write `{{delivery.insideDhaka}}` and `{{delivery.outsideDhaka}}` (the same keys
// as the info pages, clients/<id>/content/README) instead of typing an amount, so a fee changed in
// admin shows on the banner too. Values are the fees checkout charges, as the shop prints prices.

/** The values banner copy may use, from the storefront settings' `delivery`. */
export function bannerValues(delivery: DeliverySettings | undefined): Placeholders {
  const fees = deliveryFees(delivery);
  const price = (n: number | undefined) => (n === undefined ? undefined : formatPrice(n));
  return {
    "delivery.insideDhaka": price(fees.inside),
    "delivery.outsideDhaka": price(fees.outside),
  };
}

/** Sentences end with . ! ? or । before a space or the end ("H.265" is one word). */
const SENTENCES = /(?<=[.!?।])\s+/;

/**
 * `text` with its placeholders filled. A sentence with a placeholder that has no value (fees not
 * read, or a key banners do not know) is left out, so the shop never shows "{{…}}" or "Delivery
 * inside Dhaka"; undefined when nothing is left. Text without placeholders is returned as it is.
 */
export function fillBannerText(text: string, values: Placeholders): string | undefined {
  if (!text.includes("{{")) return text;
  const kept = text
    .trim()
    .split(SENTENCES)
    .flatMap((s) => {
      const filled = fillText(s, values);
      return filled === undefined ? [] : [filled];
    });
  return kept.join(" ").trim() || undefined;
}
