import type { Check, L10n } from "@technova/clients/builder";
import type { BuildStatus, PackageLine, PackageRequest, RequestedLine } from "./account-view.ts";
import { routes } from "../routes.ts";

// A read-only shared package `/b/{code}` (issue 600; Figma P-11 244:14114), as the Store API
// sends it (apps/backend src/lib/builder/share.ts). Pure helpers for the page and its tests.

/** 128 random bits as base64url (the backend's `SHARE_CODE`): anything else is a 404 at once. */
export const SHARE_CODE = /^[A-Za-z0-9_-]{22}$/;

export const sharedPath = (code: string) => `${routes.sharedPackage}/${code}`;

export type SharedPackage = PackageRequest & {
  code: string;
  shared_at: string;
  /** null when it cannot be priced now. */
  label: L10n | null;
  /** The snapshot taken when it was shared. */
  shared: { total: number; lines: PackageLine[] };
  /** Priced again now; null when it cannot be. */
  current: {
    status: BuildStatus;
    total: number;
    lines: PackageLine[];
    requested?: RequestedLine[] | null;
    installation: { mode: string; amount: number | null };
    checks: (Pick<Check, "level" | "message"> & { id: string })[];
  } | null;
  price_changes: { variant_id: string; title: string; from: number; to: number }[];
  stock_flags: {
    variant_id: string;
    title: string;
    swap: { variant_id: string; title: string; price: number; reason: L10n | null } | null;
  }[];
};

/**
 * "Everything is still compatible and in stock": the package can be ordered, no part is flagged
 * every part it was shared with is still in it (a swapped part is not "all good") and no lock is
 * missing from it for want of stock.
 */
export function allGood(share: Pick<SharedPackage, "shared" | "current" | "stock_flags">) {
  if (!share.current) return false;
  const now = new Set(share.current.lines.map((l) => l.variant_id));
  return (
    share.current.status === "ok" &&
    share.stock_flags.length === 0 &&
    !share.current.requested?.length &&
    share.shared.lines.every((l) => now.has(l.variant_id))
  );
}
