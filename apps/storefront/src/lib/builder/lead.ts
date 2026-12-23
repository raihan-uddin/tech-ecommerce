import { normalizeBdMobile } from "@technova/ui";
import type { CctvAnswers, Picks } from "@technova/clients/builder";
import { neededByError, type FieldError } from "../demand.ts";
import { decodeState, DEFAULT_STATE } from "./state.ts";

// "Book site survey" and "Talk to an engineer" (issue 610): the form's rules, matching the
// backend's strict validator (POST /store/builder/leads). Name, an 11-digit 01… mobile and the
// area are required; the preferred date (today to two years ahead) and the note are optional.
// The package is the builder's answers and picks (encoded like a shared link); the server
// prices it again.

export const LEAD_KINDS = ["site_survey", "engineer"] as const;
export type LeadKind = (typeof LEAD_KINDS)[number];

/** The package a request carries: what the builder would price. */
export type LeadPackageRequest = { answers: CctvAnswers; picks?: Picks };

export interface LeadBody {
  kind: LeadKind;
  name: string;
  phone: string;
  area: string;
  preferred_date?: string;
  note?: string;
  request?: LeadPackageRequest;
  locale: "en" | "bn";
}

const text = (form: FormData, key: string, max: number) => {
  const v = form.get(key);
  return typeof v === "string" ? v.trim().slice(0, max) : "";
};

/**
 * The package from its hidden field `p` (the builder's encoded state, as Save package sends it),
 * decoded and checked field by field. Undefined when there is none or it does not decode.
 */
function requestOf(form: FormData): LeadPackageRequest | undefined {
  const p = text(form, "p", 4000);
  if (!p) return undefined;
  const state = decodeState(p);
  if (state === DEFAULT_STATE) return undefined;
  return { answers: state.answers, picks: state.picks };
}

export function parseLeadForm(
  form: FormData,
  now = new Date(),
): { ok: true; body: LeadBody } | { ok: false; errors: Record<string, FieldError> } {
  const errors: Record<string, FieldError> = {};
  const kind = text(form, "kind", 20) as LeadKind;
  const name = text(form, "name", 120);
  const rawPhone = text(form, "phone", 40);
  const phone = normalizeBdMobile(rawPhone);
  const area = text(form, "area", 120);
  const date = text(form, "preferred_date", 10);
  const note = text(form, "note", 1000);
  if (!name) errors.name = "required";
  if (!rawPhone) errors.phone = "required";
  else if (!phone) errors.phone = "phone";
  // The backend needs at least 2 characters.
  if (area.length < 2) errors.area = "required";
  const dateError = date ? neededByError(date, now) : null;
  if (dateError) errors.preferred_date = dateError;
  if (!LEAD_KINDS.includes(kind) || Object.keys(errors).length) return { ok: false, errors };
  const request = requestOf(form);
  return {
    ok: true,
    body: {
      kind,
      name,
      phone: phone!,
      area,
      ...(date ? { preferred_date: date } : {}),
      ...(note ? { note } : {}),
      ...(request ? { request } : {}),
      locale: text(form, "locale", 2) === "bn" ? "bn" : "en",
    },
  };
}
