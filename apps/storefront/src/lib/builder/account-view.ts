import type { CctvAnswers, Picks } from "@technova/clients/builder";
import type { SecurityDraft, SecurityState } from "./security-state.ts";
import { encodeSecurity, SECURITY_STEPS } from "./security-state.ts";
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

/** Asked for and not charged: a lock that is out of stock. It has no price and is in no total. */
export interface RequestedLine {
  variant_id: string;
  title: string;
  quantity: number;
}

/** What opens a package again, by builder. A security package comes without its door answer. */
export type PackageRequest =
  | { builder?: "cctv"; request: { answers: CctvAnswers; picks?: Picks } }
  | {
      builder: "security";
      request: { answers: SecurityDraft; picks?: SecurityState["picks"] };
      /** The fire and escape door question is asked before anything is done with the package. */
      ask_escape_door?: true;
    };

export type SavedPackage = PackageRequest & {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
  saved: { total: number; status: BuildStatus; lines: PackageLine[] };
  /** Priced again now: `delta` < 0 is cheaper than when saved. null: it cannot be priced now. */
  current: {
    total: number;
    status: BuildStatus;
    delta: number;
    lines: PackageLine[];
    requested?: RequestedLine[] | null;
  } | null;
  state: "draft" | "quoted";
  quotation: { id: string; number: string; status: QuotationStatus; expires_at: string } | null;
};

export type QuotationStatus = "quoted" | "accepted" | "cancelled" | "expired";

export interface Quotation {
  id: string;
  number: string;
  title: string;
  source: "builder" | "staff";
  /** Which builder made it; a staff quotation has none. */
  builder?: "cctv" | "security" | null;
  status: QuotationStatus;
  saved_package_id: string | null;
  lines: PackageLine[];
  requested?: RequestedLine[] | null;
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
export function editHref(pkg: PackageRequest) {
  if (pkg.builder === "security") {
    const { answers, picks = {} } = pkg.request;
    return `${routes.builder}/security?p=${encodeSecurity({ answers, picks, step: SECURITY_STEPS.length })}`;
  }
  const { answers, picks = {} } = pkg.request;
  return `${routes.builder}/cctv?p=${encodeState({ answers, picks, step: 7 })}`;
}

/** The door question comes first: a quotation, a link or the cart need the builder's answer. */
export const asksDoor = (pkg: PackageRequest) =>
  pkg.builder === "security" && !!pkg.ask_escape_door;

/** "4 × Dome camera · 8-ch recorder · 2 TB disk": what is in it, in the engine's order. */
export const lineSummary = (lines: readonly PackageLine[]) =>
  lines
    .map((l) => (l.quantity > 1 && !byMetre(l.role) ? `${l.quantity} × ${l.title}` : l.title))
    .join(" · ");

/** "2 × Magnetic lock": what is asked for and not charged. */
export const requestedSummary = (requested: readonly RequestedLine[]) =>
  requested.map((r) => `${r.quantity} × ${r.title}`).join(" · ");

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
