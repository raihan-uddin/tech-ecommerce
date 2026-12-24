import type { BuildResult, Picks } from "@technova/clients/builder";
import { lineUnits, type CartLineView } from "../cart-view.ts";

// A builder package in the cart (issues 594, 203; Figma P-09 243:13734). The backend adds the
// package's lines with `metadata.package` (apps/backend/src/lib/builder/cart-package.ts); here the
// cart lines are grouped back into packages for the cart page. The backend names the package and
// makes its "Edit in builder" state. Pure: no Medusa calls.

export interface CartPackageMeta {
  id: string;
  /** The line's part in the package: camera, recorder, disk, … */
  role: string;
  label: { en: string; bn: string };
  /** The builder's `?p=` value that reopens this package. */
  edit: string;
  /**
   * How the installation is priced (`BuildResult.installation.mode`). It is never a cart line
   * and never in the total (owner, 16 Dec, #1328); #1332 shows `builder.installationPhone` for
   * "phone". Empty when unknown.
   */
  install: string;
  /** `installAmountOf`: taka, null (no amount) or absent (not known). */
  installAmount?: number | null;
}

const PKG_ID = /^pkg_[a-f0-9]{8,32}$/;
const short = (v: unknown, max: number) => (typeof v === "string" && v.length <= max ? v : null);

/** The package a cart line belongs to, from its metadata; null for an ordinary line. */
export function packageMeta(metadata: unknown): CartPackageMeta | null {
  const p = (metadata as { package?: unknown } | null | undefined)?.package as
    Record<string, unknown> | undefined;
  if (!p || typeof p !== "object" || typeof p.id !== "string" || !PKG_ID.test(p.id)) return null;
  const label = (p.label ?? {}) as Record<string, unknown>;
  const en = short(label.en, 120);
  const bn = short(label.bn, 120);
  const installAmount = installAmountOf(p);
  return {
    id: p.id,
    role: short(p.role, 40) ?? "",
    label: { en: en ?? "", bn: bn ?? en ?? "" },
    edit: short(p.edit, 2000) ?? "",
    install: short(p.install, 20) ?? "",
    ...(installAmount !== undefined && { installAmount }),
  };
}

export interface PackageGroup {
  kind: "package";
  id: string;
  label: { en: string; bn: string };
  edit: string;
  /** How the installation is priced (never a line, never in `total`). */
  install: string;
  /** Taka, null (no amount) or absent (not known); see `installShown`. */
  installAmount?: number | null;
  /** The parts, in the order they were added. */
  lines: CartLineView[];
  /** Units of the parts. */
  count: number;
  /** The parts' live prices, taka. */
  total: number;
}

export type CartEntry = { kind: "line"; line: CartLineView } | PackageGroup;

/** Cart lines with each package's lines gathered into one group, where its first line was. */
export function groupCartLines(items: readonly CartLineView[]): CartEntry[] {
  const entries: CartEntry[] = [];
  const groups = new Map<string, PackageGroup>();
  for (const line of items) {
    const pkg = line.pkg;
    if (!pkg) {
      entries.push({ kind: "line", line });
      continue;
    }
    let group = groups.get(pkg.id);
    if (!group) {
      group = {
        kind: "package",
        id: pkg.id,
        label: pkg.label,
        edit: pkg.edit,
        install: pkg.install,
        ...(pkg.installAmount !== undefined && { installAmount: pkg.installAmount }),
        lines: [],
        count: 0,
        total: 0,
      };
      groups.set(pkg.id, group);
      entries.push(group);
    }
    group.lines.push(line);
    group.count += lineUnits(line);
    group.total += line.total;
  }
  return entries;
}

/**
 * What a package's installation costs, as the backend stored it with the package (issue 2106):
 * whole taka; null: no amount (confirmed by phone, a survey, the customer installs); undefined:
 * not known (a cart or order from before the amount was kept). Never part of a total.
 */
function installAmountOf(p: Record<string, unknown>): number | null | undefined {
  if (!Object.hasOwn(p, "install_amount")) return undefined;
  const amount = p.install_amount;
  return typeof amount === "number" && Number.isInteger(amount) && amount > 0 ? amount : null;
}

/**
 * What the pages say about a package's installation: its amount, "phone" (the shop confirms the
 * price by phone: priced that way, or priced by value with no amount now), or nothing.
 */
export function installShown(
  g: Pick<PackageGroup, "install" | "installAmount">,
): { amount: number } | "phone" | null {
  if (typeof g.installAmount === "number") return { amount: g.installAmount };
  if (g.install === "phone") return "phone";
  return g.installAmount === null && (g.install === "band" || g.install === "per_door")
    ? "phone"
    : null;
}

/**
 * The installation of each builder package on an order, once per package, as the pages say it:
 * the amount, "phone", "survey" (quoted after a site survey) or "self" (the customer installs).
 * A package without the stored key (an order from before it) and one the shop does not install
 * have no entry: nothing is said about them.
 */
export function orderInstallations(items: readonly { metadata?: unknown }[]): {
  id: string;
  label: { en: string; bn: string };
  shown: { amount: number } | "phone" | "survey" | "self";
}[] {
  const seen = new Map<string, CartPackageMeta>();
  for (const item of items) {
    const pkg = packageMeta(item.metadata);
    if (pkg && !seen.has(pkg.id)) seen.set(pkg.id, pkg);
  }
  return [...seen.values()].flatMap((pkg) => {
    if (pkg.installAmount === undefined) return [];
    const shown =
      installShown(pkg) ??
      (pkg.install === "survey" || pkg.install === "self" ? pkg.install : null);
    return shown ? [{ id: pkg.id, label: pkg.label, shown }] : [];
  });
}

/** The stored installation amount of each package that has one, by package id. */
export function packageInstallations(entries: readonly CartEntry[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of entries) {
    if (e.kind === "package" && typeof e.installAmount === "number") out[e.id] = e.installAmount;
  }
  return out;
}

/**
 * What the page showed for each package, sent with the order (lib/checkout-price.ts): the
 * amount, or null when it showed none.
 */
export function seenInstallations(
  items: readonly Pick<CartLineView, "pkg">[],
): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const { pkg } of items) if (pkg) out[pkg.id] ??= pkg.installAmount ?? null;
  return out;
}

/** The picks that reproduce a priced package exactly (what the cart and "Edit" send back). */
export function picksOf(result: BuildResult): Picks {
  const one = (role: string) => {
    const l = result.lines.find((x) => x.role === role);
    return l ? { variant_id: l.variant_id, quantity: l.quantity } : undefined;
  };
  const cameras = result.lines
    .filter((l) => l.role === "camera")
    .map((l) => ({
      variant_id: l.variant_id,
      quantity: l.quantity,
      ...(l.mount ? { mount: l.mount } : {}),
    }));
  const recorder = one("recorder");
  const disk = one("disk");
  const poe = one("poe_switch");
  return {
    ...(cameras.length ? { cameras } : {}),
    ...(recorder ? { recorder } : {}),
    ...(disk ? { disk } : {}),
    ...(poe ? { poe_switch: poe } : {}),
  };
}
