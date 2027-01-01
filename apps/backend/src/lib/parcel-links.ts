import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";
import { trackingTemplates } from "./couriers";
import { nameOf } from "./email/typed-text";
import { otherAddresses } from "./notifications/gate";
import {
  COURIER_NAME_ADDRESS,
  PARCEL_LINK_REFUSED,
  PARCEL_NUMBER_ADDRESS,
} from "./parcel-link-text";

// What staff type for one parcel is in the customer's emails and on the tracking page: the
// courier, the tracking number and the link. A link leads to a courier whose tracking link the
// Owner saved; a mail app makes a link of an address in the other two as well.

export type ParcelLabel = {
  tracking_number?: unknown;
  tracking_url?: unknown;
  label_url?: unknown;
};

/** The websites of the saved tracking links. */
export const courierHosts = (templates: Record<string, string>): string[] =>
  Object.values(templates).flatMap((template) => {
    const url = template.replaceAll("{tracking_number}", "1");
    return URL.canParse(url) ? [new URL(url).hostname.toLowerCase()] : [];
  });

/** https on one of `hosts`, with or without "www." and nothing else before it, and without a user name, a port or a backslash. */
export function isCourierLink(link: string, hosts: readonly string[]): boolean {
  if (!/^https:\/\/[a-z\d.-]+(?:[/?#][^\s\\]*)?$/i.test(link) || !URL.canParse(link)) return false;
  const plain = (host: string) => host.replace(/^www\./, "");
  const host = plain(new URL(link).hostname);
  return hosts.some((h) => plain(h) === host);
}

/** The links that were typed; Medusa's own form sends "#" for an empty one. */
const typedLinks = (label: ParcelLabel) =>
  [label.tracking_url, label.label_url].flatMap((v) => {
    const link = typeof v === "string" ? v.trim() : "";
    return link && link !== "#" ? [link] : [];
  });

/** Why this parcel cannot be saved, or null. A link that the parcel has already is no change. */
export async function parcelTextProblem(
  container: MedusaContainer,
  labels: readonly ParcelLabel[],
  { courier, fulfillmentId }: { courier?: unknown; fulfillmentId?: string },
): Promise<string | null> {
  const isAddress = (v: unknown) => typeof v === "string" && otherAddresses(v, []).length > 0;
  // "S.A.Paribahan" is a name: `checkLabels` saves it as "S.A. Paribahan".
  if (isAddress(courier)) {
    const name = (courier as string).normalize("NFKC");
    if (!nameOf(name) || /[/@\\]/.test(name)) return COURIER_NAME_ADDRESS;
  }
  if (labels.some((l) => isAddress(l.tracking_number))) return PARCEL_NUMBER_ADDRESS;
  const links = labels.flatMap(typedLinks);
  if (!links.length) return null;
  const hosts = courierHosts(await trackingTemplates(container));
  const others = links.filter((link) => !isCourierLink(link, hosts));
  if (!others.length) return null;
  const [parcel] = fulfillmentId
    ? await container
        .resolve(Modules.FULFILLMENT)
        .listFulfillments({ id: [fulfillmentId] }, { relations: ["labels"], take: 1 })
    : [];
  const saved = (parcel?.labels ?? []).flatMap(typedLinks);
  return others.every((link) => saved.includes(link)) ? null : PARCEL_LINK_REFUSED;
}
