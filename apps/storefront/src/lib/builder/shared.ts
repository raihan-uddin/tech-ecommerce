import type { Check, CctvAnswers, L10n, Picks } from "@technova/clients/builder";
import type { BuildStatus, PackageLine } from "./account-view.ts";
import { routes } from "../routes.ts";

// A read-only shared package `/b/{code}` (issue 600; Figma P-11 244:14114), as the Store API
// sends it (apps/backend src/lib/builder/share.ts). Pure helpers for the page and its tests.

/** 128 random bits as base64url (the backend's `SHARE_CODE`): anything else is a 404 at once. */
export const SHARE_CODE = /^[A-Za-z0-9_-]{22}$/;

export const sharedPath = (code: string) => `${routes.sharedPackage}/${code}`;

export interface SharedPackage {
  code: string;
  shared_at: string;
  request: { answers: CctvAnswers; picks?: Picks };
  label: L10n;
  /** The snapshot taken when it was shared. */
  shared: { total: number; lines: PackageLine[] };
  /** Priced again now. */
  current: {
    status: BuildStatus;
    total: number;
    lines: PackageLine[];
    installation: { mode: string; amount: number | null };
    checks: Check[];
  };
  price_changes: { variant_id: string; title: string; from: number; to: number }[];
  stock_flags: {
    variant_id: string;
    title: string;
    swap: { variant_id: string; title: string; price: number; reason: L10n | null } | null;
  }[];
}
