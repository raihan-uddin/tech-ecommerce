"use server";

import { backendClientHeaders } from "../backend-headers.ts";
import { medusa } from "../medusa.ts";
import { parseContactForm, type ContactError } from "../contact.ts";
import { isTurnstileFailure, turnstileHeader } from "../turnstile.ts";

// Server action for the Contact page form (#248), posting to the backend's POST /store/contact.
// The backend emails the staff; it answers 201 {ok: true}, 429 when the visitor sent too many,
// 503 when the email could not go out, 403 `turnstile_failed` when the bot check failed (#34). The message is never logged.

export interface ContactState {
  status: "idle" | "sent" | "invalid" | "failed" | "limited" | "unavailable" | "bot";
  errors?: Record<string, ContactError>;
}

/** Bots fill every field; people never see this one. The backend checks it too. */
const HONEYPOT = "website";

export async function sendContact(_prev: ContactState, form: FormData): Promise<ContactState> {
  if (form.get(HONEYPOT)) return { status: "sent" };
  const parsed = parseContactForm(form);
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors };
  try {
    // The shopper's IP (per-shopper rate limit), not the server's.
    const res = await medusa().client.fetch<{ ok?: boolean }>("/store/contact", {
      method: "POST",
      body: parsed.body,
      headers: { ...(await backendClientHeaders()), ...turnstileHeader(form) },
    });
    return res?.ok === true ? { status: "sent" } : { status: "failed" };
  } catch (err) {
    const { status, message } = err as { status?: number; message?: string };
    if (isTurnstileFailure(status, message)) return { status: "bot" };
    console.error("contact POST failed", status ?? "no response");
    return { status: status === 429 ? "limited" : status === 503 ? "unavailable" : "failed" };
  }
}
