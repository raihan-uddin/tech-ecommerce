import type { CctvAnswers, Picks } from "@technova/clients/builder";
import { routes } from "../routes.ts";
import { byMetre, encodeState } from "./state.ts";

// Saved packages (F-30, issue 225) and quotations (F-33, issue 607) in the customer account
// (issue 925), as the Store API sends them (apps/backend src/lib/builder/account.ts). Pure helpers
// for the pages; the reads and actions are in lib/builder-account.ts and lib/actions.

/** A package line as stored and priced again (no thumbnail, path or cost). */
export interface PackageLine {
  role: string;
  variant_id: string;
  product_id: string;
  title: string;
  quantity: number;
  unit_price: number;
  total: number;
  mount?: string;
}

export type BuildStatus = "ok" | "blocked" | "incomplete";

export interface SavedPackage {
  id: string;
  name: string;
  request: { answers: CctvAnswers; picks: Picks };
  created_at: string;
  updated_at: string;
  saved: { total: number; status: BuildStatus; lines: PackageLine[] };
  /** Priced again now: `delta` < 0 is cheaper than when saved. */
  current: { total: number; status: BuildStatus; delta: number; lines: PackageLine[] };
  state: "draft" | "quoted";
  quotation: { id: string; number: string; status: QuotationStatus; expires_at: string } | null;
}

export type QuotationStatus = "quoted" | "accepted" | "cancelled" | "expired";

export interface Quotation {
  id: string;
  number: string;
  title: string;
  source: "builder" | "staff";
  status: QuotationStatus;
  saved_package_id: string | null;
  lines: PackageLine[];
  total: number;
  locale: "en" | "bn";
  quoted_at: string;
  /** The last moment Accept works (end of the 7th day, Dhaka). Not a price promise. */
  expires_at: string;
  accepted_at: string | null;
  has_pdf: boolean;
}

/**
 * The builder opened on Review with the saved answers and parts. The backend keeps the parts
 * through `reopenPicks`, so "no PoE switch" stays a choice and nothing is added back.
 */
export const editHref = (pkg: Pick<SavedPackage, "request">) =>
  `${routes.builder}/cctv?p=${encodeState({ answers: pkg.request.answers, picks: pkg.request.picks, step: 7 })}`;

/** "4 × Dome camera · 8-ch recorder · 2 TB disk": what is in it, in the engine's order. */
export const lineSummary = (lines: readonly PackageLine[]) =>
  lines
    .map((l) => (l.quantity > 1 && !byMetre(l.role) ? `${l.quantity} × ${l.title}` : l.title))
    .join(" · ");

/** Pieces in a quotation: a cable sold by the metre counts as one item, not its length. */
export const pieceCount = (lines: readonly PackageLine[]) =>
  lines.reduce((n, l) => n + (byMetre(l.role) ? 1 : l.quantity), 0);

/** F-30's "since saved" line: cheaper (down), dearer (up), or nothing when unchanged. */
export const deltaDirection = (delta: number): "down" | "up" | null =>
  delta < 0 ? "down" : delta > 0 ? "up" : null;

/** Cameras the answers ask for (indoor + outdoor). */
export const cameraCount = (answers: Pick<CctvAnswers, "cameras">) =>
  Math.max(0, Number(answers.cameras?.indoor ?? 0)) +
  Math.max(0, Number(answers.cameras?.outdoor ?? 0));

/**
 * The builder's suggested name for "Save to my account": "Home / flat · 4 cameras" from the
 * place and camera labels (already translated), else `fallback`; at most 80 characters, the
 * backend's limit.
 */
export function defaultPackageName(
  place: string | null,
  cameras: string | null,
  fallback: string,
): string {
  const parts = [place, cameras].filter((p): p is string => !!p?.trim());
  return (parts.length ? parts.join(" · ") : fallback).slice(0, 80);
}
