import { packageOf } from "./builder/cart-line";

/**
 * What an order says about the installation of its builder packages (issue 2106): once per
 * package the shop installs, for the order emails and staff. It is paid when the shop installs:
 * never charged, in no total, and not in the cash a courier collects.
 */
export type OrderInstallation = {
  label: { en: string; bn: string };
  /** The price is confirmed by phone, quoted after a site survey, or paid at the installation. */
  price: "phone" | "survey" | "paid_there";
  /** Whole taka, only with "paid_there"; null: not kept on the order (an older one). */
  amount: number | null;
};

const PRICE: Record<string, OrderInstallation["price"]> = {
  phone: "phone",
  survey: "survey",
  band: "paid_there",
  per_door: "paid_there",
};

/** Read from metadata, so each value is checked. Nothing when the shop does not install. */
export function orderInstallations(
  items: readonly { metadata?: Record<string, unknown> | null }[] | null | undefined,
): OrderInstallation[] {
  const packages = new Map<string, OrderInstallation>();
  for (const item of items ?? []) {
    const pkg = packageOf(item);
    const price = pkg && PRICE[pkg.install];
    if (!price || packages.has(pkg.id)) continue;
    const label = pkg.label as Partial<OrderInstallation["label"]> | undefined;
    const en = typeof label?.en === "string" ? label.en : "";
    packages.set(pkg.id, {
      label: { en, bn: typeof label?.bn === "string" && label.bn ? label.bn : en },
      price,
      amount: price === "paid_there" ? installAmount(pkg.install_amount) : null,
    });
  }
  return [...packages.values()];
}

/** Whole taka above 0, or null. */
export const installAmount = (v: unknown): number | null =>
  Number.isInteger(v) && Number(v) > 0 ? Number(v) : null;
