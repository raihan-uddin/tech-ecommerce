import { formatTaka } from "./money";

/**
 * What the installation of an order's builder packages costs (issue 2106), for staff. The server
 * keeps it on every line of the package (`metadata.package.install_amount`, beside `install`,
 * how it is priced) as the customer confirmed it when ordering. It is paid when the shop
 * installs: not part of the order total, and not part of the cash a courier collects.
 */
type Pair = { en: string; bn: string };
export type PackageInstallation = { id: string; name: Pair; text: Pair };

const TEXT: Record<string, Pair> = {
  phone: { en: "Price still to be confirmed over the phone", bn: "দাম ফোনে নিশ্চিত করা হবে" },
  survey: { en: "Price to be quoted after a site survey", bn: "সাইট সার্ভের পর দাম জানাতে হবে" },
  self: { en: "The customer installs", bn: "গ্রাহক নিজে বসাবেন" },
  off: { en: "No installation offered: delivery only", bn: "ইনস্টলেশন দেওয়া হয় না: শুধু ডেলিভারি" },
};
const UNKNOWN: Pair = {
  en: "Not known: the shop did not save this yet when the order was placed",
  bn: "জানা নেই: এই অর্ডারের সময় এই তথ্য সেভ করা হতো না",
};

/** Once per package, from its first line; nothing for an order without a package. */
export function packageInstallations(
  items: readonly { metadata?: Record<string, unknown> | null }[] | null | undefined,
): PackageInstallation[] {
  const out = new Map<string, PackageInstallation>();
  for (const item of items ?? []) {
    const p = item.metadata?.package as Record<string, unknown> | null | undefined;
    if (!p || typeof p !== "object" || typeof p.id !== "string" || out.has(p.id)) continue;
    const label = (p.label ?? {}) as { en?: unknown; bn?: unknown };
    const en = typeof label.en === "string" ? label.en : "";
    const amount = p.install_amount;
    const mode = typeof p.install === "string" ? p.install : "";
    const text: Pair = !Object.hasOwn(p, "install_amount")
      ? UNKNOWN
      : typeof amount === "number" && Number.isInteger(amount) && amount > 0
        ? {
            en: `Customer pays at installation: ${formatTaka(amount)}`,
            bn: `ইনস্টলেশনের সময় গ্রাহক দেবেন: ${formatTaka(amount)}`,
          }
        : (TEXT[mode === "band" || mode === "per_door" ? "phone" : mode] ?? UNKNOWN);
    out.set(p.id, {
      id: p.id,
      name: { en, bn: typeof label.bn === "string" && label.bn ? label.bn : en },
      text,
    });
  }
  return [...out.values()];
}
