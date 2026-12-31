import type {
  BuilderSettings,
  Check,
  CheckId,
  Fix,
  L10n,
  Line,
  LineRole,
  Swap,
} from "./builder.ts";
import {
  costOf,
  lineOf,
  notEnough,
  sellable,
  t,
  taka,
  unitPrice,
  type EngineContext,
  type Part,
} from "./builder-parts.ts";
import { belowMinMargin } from "./pricing-guard.ts";

/**
 * What every builder's rules share about a package being built (issue 606): its state, its checks,
 * and the rules over the finished lines (stock, margin, changed prices, installation band).
 */

export interface State {
  ctx: EngineContext;
  byVariant: Map<string, Part>;
  catalogue: Part[];
  lines: Line[];
  checks: Check[];
  swaps: Swap[];
  missing: boolean;
}

export const check = (
  s: State,
  id: CheckId,
  level: Check["level"],
  message: L10n,
  fix?: Fix,
  extra?: Pick<Check, "missing_data" | "price_change">,
) => {
  s.checks.push({ id, level, message, ...(fix ? { fix } : {}), ...extra });
  if (id === "missing_part" && level === "block") s.missing = true;
};

/** "(data missing: 12 products without max_hdd_tb)" for a message, or "". */
export const gapText = (g: { missing_data: { key: string; products: number }[] }) => {
  const parts = g.missing_data.map((m) =>
    m.products ? `${m.products} without ${m.key}` : `no product has ${m.key}`,
  );
  return parts.length ? ` (data missing: ${parts.join(", ")})` : "";
};

/** The installation price for a package worth `items`: the first band it fits, else a survey. */
export function installBand(items: number, settings: BuilderSettings): number | null {
  const band = [...settings.installation.bands]
    .sort((a, b) => a.up_to - b.up_to)
    .find((b) => items <= b.up_to);
  return band ? band.price : null;
}

/** An accessory from settings, or a warning that it is not added. */
export function accessory(
  s: State,
  variantId: string | null,
  role: LineRole,
  quantity: number,
  reason: L10n,
  id: CheckId,
  missing: L10n,
) {
  if (!quantity) return;
  const part = variantId ? s.byVariant.get(variantId) : undefined;
  if (!part || !sellable(part, quantity)) {
    check(s, id, "warn", missing);
    return;
  }
  s.lines.push(lineOf(part, role, quantity, true, reason));
  check(s, id, "ok", reason);
}

/**
 * Margin guard (#560): the lines whose cost is known must sell for at least cost + the shop's
 * minimum margin. Lines without a cost are left out (a shop may have none yet). The message never
 * shows a cost: the customer is offered an engineer instead.
 */
export function marginGuard(s: State) {
  let cost = 0;
  let price = 0;
  for (const l of s.lines) {
    const c = s.byVariant.get(l.variant_id)?.cost;
    if (typeof c !== "number" || c <= 0) continue;
    cost += c * l.quantity;
    price += l.total;
  }
  if (cost > 0 && (price <= 0 || belowMinMargin(price, cost, s.ctx.min_margin_pct))) {
    check(
      s,
      "margin",
      "block",
      t(
        "This package cannot be priced online: ask an engineer for a quote.",
        "এই প্যাকেজের দাম অনলাইনে দেওয়া যাচ্ছে না: কোটেশনের জন্য একজন ইঞ্জিনিয়ারকে জিজ্ঞেস করুন।",
      ),
    );
  }
}

/**
 * Stock across lines: the same variant can be on several lines (two camera picks of one model,
 * two accessory settings naming one product, a pick that is also an accessory). Lines of one
 * variant and role are merged; when the package needs more of a variant than can be sold, the
 * package is blocked with a `stock` check.
 */
export function stockAcrossLines(s: State) {
  const merged: Line[] = [];
  for (const l of s.lines) {
    const same = merged.find((m) => m.variant_id === l.variant_id && m.role === l.role);
    if (!same) {
      merged.push({ ...l });
      continue;
    }
    same.quantity += l.quantity;
    // One cart line: its quantity may reach a tier (issue 1510).
    const part = s.byVariant.get(same.variant_id)!;
    same.unit_price = unitPrice(part, same.quantity);
    same.total = costOf(part, same.quantity);
    same.auto = same.auto && l.auto;
    // One model for both groups (#1344): the line covers every camera, so no single mount.
    if (same.mount !== l.mount) {
      delete same.mount;
      delete same.reason;
    }
  }
  s.lines = merged;
  const need = new Map<string, number>();
  for (const l of merged) need.set(l.variant_id, (need.get(l.variant_id) ?? 0) + l.quantity);
  for (const [variant, quantity] of need) {
    const part = s.byVariant.get(variant)!;
    if (sellable(part, quantity)) continue;
    const short = notEnough(part, quantity);
    check(
      s,
      "stock",
      "block",
      t(
        `${part.title}: ${quantity} needed. ${short.en}.`,
        `${part.title}: ${quantity}টি দরকার। ${short.bn}।`,
      ),
    );
  }
}

/** Lines whose price is not the one the customer saw: the old and new price, and why. */
export function priceChanges(s: State, seen: Record<string, number> | undefined) {
  if (!seen) return;
  for (const l of s.lines) {
    const was = seen[l.variant_id];
    if (typeof was !== "number" || was === l.unit_price) continue;
    // A line moved to another quantity tier (issue 1510): a price level of today, not a change.
    const part = s.byVariant.get(l.variant_id);
    if (part && (was === part.price || (part.tiers ?? []).some((t) => t.amount === was))) continue;
    check(
      s,
      "price_changed",
      "warn",
      t(
        `${l.title}: ${taka(was)} → ${taka(l.unit_price)} (today's price; prices are confirmed when you order).`,
        `${l.title}: ${taka(was)} → ${taka(l.unit_price)} (আজকের দাম; অর্ডারের সময় দাম নিশ্চিত হয়)।`,
      ),
      undefined,
      { price_change: { variant_id: l.variant_id, from: was, to: l.unit_price } },
    );
  }
}
