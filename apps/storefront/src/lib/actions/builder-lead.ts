"use server";

import type { FieldError } from "../demand.ts";
import { backendClientHeaders } from "../backend-headers.ts";
import { parseLeadForm } from "../builder/lead.ts";
import { medusa } from "../medusa.ts";
import { isTurnstileFailure, turnstileHeader } from "../turnstile.ts";

// Server action for "Book site survey" and "Talk to an engineer" (issue 610). Posts to
// POST /store/builder/leads: 201 {ok, lead_number} even when the staff email cannot be sent,
// 429 when the shopper sent too many, 403 `turnstile_failed` when the bot check failed. Nothing
// the shopper typed is logged.

export interface LeadState {
  status: "idle" | "sent" | "invalid" | "failed" | "limited" | "bot";
  errors?: Record<string, FieldError>;
  /** The request number, Latin digits, when the backend stored the request. */
  number?: string;
  /** The mobile the shopper gave, for "we'll call 01…". */
  phone?: string;
}

/** Bots fill every field; people never see this one. The backend checks it too. */
const HONEYPOT = "website";

export async function sendLead(_prev: LeadState, form: FormData): Promise<LeadState> {
  if (form.get(HONEYPOT)) return { status: "sent" };
  const parsed = parseLeadForm(form);
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors };
  try {
    // The shopper's IP (per-shopper rate limit), not the server's.
    const res = await medusa().client.fetch<{ ok?: boolean; lead_number?: string }>(
      "/store/builder/leads",
      {
        method: "POST",
        body: parsed.body,
        headers: { ...(await backendClientHeaders()), ...turnstileHeader(form) },
      },
    );
    if (res?.ok !== true) return { status: "failed" };
    return {
      status: "sent",
      phone: parsed.body.phone,
      ...(res.lead_number ? { number: res.lead_number } : {}),
    };
  } catch (err) {
    const { status, message } = err as { status?: number; message?: string };
    if (isTurnstileFailure(status, message)) return { status: "bot" };
    console.error("builder lead POST failed", status ?? "no response");
    return { status: status === 429 ? "limited" : "failed" };
  }
}
