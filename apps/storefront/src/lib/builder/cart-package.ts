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
  return {
    id: p.id,
    role: short(p.role, 40) ?? "",
    label: { en: en ?? "", bn: bn ?? en ?? "" },
    edit: short(p.edit, 2000) ?? "",
    install: short(p.install, 20) ?? "",
  };
}

export interface PackageGroup {
  kind: "package";
  id: string;
  label: { en: string; bn: string };
  edit: string;
  /** How the installation is priced (never a line, never in `total`). */
  install: string;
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

export interface OrderInstallation {
  id: string;
  label: { en: string; bn: string };
  price: "phone" | "survey" | "paid_there";
  amount?: number;
}

/**
 * What an order says about the installation of its packages (issue 2106), once per package, as the
 * cart does: `price` is how it is priced, `amount` what the backend kept with the order (taka, for
 * a package paid at the installation). Nothing when the shop does not install.
 */
export function orderInstallations(items: readonly { metadata?: unknown }[]): OrderInstallation[] {
  const packages = new Map(
    items.flatMap((i) => {
      const pkg = packageMeta(i.metadata);
      return pkg ? [[pkg.id, { pkg, metadata: i.metadata }] as const] : [];
    }),
  );
  return [...packages.values()].flatMap(
    ({ pkg: { id, label, install }, metadata }): OrderInstallation[] => {
      if (install === "phone" || install === "survey") return [{ id, label, price: install }];
      if (install !== "band" && install !== "per_door") return [];
      const amount = (metadata as { package: { install_amount?: unknown } }).package.install_amount;
      const known = typeof amount === "number" && amount > 0;
      return [{ id, label, price: "paid_there", ...(known && { amount }) }];
    },
  );
}

/**
 * The installation amount to show for a cart package priced by bands (issue 592): the engine's
 * own amount (band plus the above-15-ft extra) for the package's state, priced again now, so the
 * cart says what the builder and the PDF say. Shown for information only: it is never a cart
 * line and never in a payable total (lead, 24 Dec). null when the engine does not price it by a
 * band now, or its parts are not the cart's (a swapped or re-priced part): then the group's
 * "package with installation" would not be the PDF total, so nothing is shown.
 */
export function bandInstallation(
  group: Pick<PackageGroup, "install" | "total">,
  result:
    | { installation: { mode: string; amount: number | null }; totals: { items: number } }
    | null
    | undefined,
): number | null {
  if (group.install !== "band" && group.install !== "per_door") return null;
  if (result?.installation.mode !== group.install) return null;
  const amount = result.installation.amount;
  if (typeof amount !== "number" || amount <= 0) return null;
  return result.totals.items === group.total ? amount : null;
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
