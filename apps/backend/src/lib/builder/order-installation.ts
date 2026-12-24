import { formatPrice } from "../email/format";

/**
 * The installation of the builder packages on an order (issue 2106), for the order emails and
 * the invoice: one line per package, said beside the totals and never part of them. It is paid
 * when the shop installs, and stays as the customer confirmed it when ordering.
 *
 * Reads the line's `metadata.package` itself (what the field is: cart-package.ts), so that the
 * email templates can use this file without loading the builder.
 */
export type OrderInstallation = {
  package_id: string;
  label: { en: string; bn: string };
  /** How it is priced (`installation.mode`). */
  mode: string;
  /** Whole taka, or null: no amount. */
  amount: number | null;
};

/** Once per package, from its first line. A package without the stored key has no entry. */
export function orderInstallations(
  items: readonly { metadata?: Record<string, unknown> | null }[] | null | undefined,
): OrderInstallation[] {
  const out = new Map<string, OrderInstallation>();
  for (const item of items ?? []) {
    const pkg = item.metadata?.package as Record<string, unknown> | null | undefined;
    if (!pkg || typeof pkg !== "object" || typeof pkg.id !== "string") continue;
    // Without the key the order is from before the amount was kept: not known, so not said.
    if (!Object.hasOwn(pkg, "install_amount") || out.has(pkg.id)) continue;
    const label = (pkg.label ?? {}) as { en?: unknown; bn?: unknown };
    const amount = pkg.install_amount;
    out.set(pkg.id, {
      package_id: pkg.id,
      label: {
        en: typeof label.en === "string" ? label.en : "",
        bn: typeof label.bn === "string" ? label.bn : "",
      },
      mode: typeof pkg.install === "string" ? pkg.install : "",
      amount: typeof amount === "number" && Number.isInteger(amount) && amount > 0 ? amount : null,
    });
  }
  return [...out.values()];
}

// The storefront's words for the same facts (cart.packageInstallation*, builder.installation*).
const T = {
  en: {
    label: (name: string) => (name ? `Installation (${name})` : "Installation"),
    amount: (price: string) => `${price}. Pay at installation. Not part of this order.`,
    phone: "We will confirm the price over the phone",
    survey: "We will quote the price after a site survey",
    self: "Delivery only: you install",
  },
  bn: {
    label: (name: string) => (name ? `ইনস্টলেশন (${name})` : "ইনস্টলেশন"),
    amount: (price: string) =>
      `${price}। ইনস্টলেশনের সময় পেমেন্ট করবেন। এই অর্ডারের মধ্যে এটি ধরা নেই।`,
    phone: "দাম ফোনে নিশ্চিত করা হবে",
    survey: "সাইট সার্ভের পর দাম জানানো হবে",
    self: "শুধু ডেলিভারি: আপনি বসাবেন",
  },
};

/**
 * [label, text] per package. With an amount: the amount and that it is paid at installation;
 * priced by phone, or by value with no amount: confirmed by phone; a survey; the customer
 * installs. Nothing for a package the shop does not install.
 */
export function installationRows(
  list: readonly OrderInstallation[],
  locale: "en" | "bn",
): [string, string][] {
  const t = T[locale];
  return list.flatMap((p): [string, string][] => {
    const name = locale === "bn" ? p.label.bn || p.label.en : p.label.en;
    const text =
      p.amount !== null
        ? t.amount(formatPrice(p.amount))
        : p.mode === "phone" || p.mode === "band" || p.mode === "per_door"
          ? t.phone
          : p.mode === "survey"
            ? t.survey
            : p.mode === "self"
              ? t.self
              : null;
    return text ? [[t.label(name), text]] : [];
  });
}
