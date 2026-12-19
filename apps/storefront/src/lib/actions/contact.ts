"use server";

import { backendClientHeaders } from "../backend-headers.ts";
import { medusa } from "../medusa.ts";
import { MAX_CONTACT_ATTACHMENT_BYTES, parseContactForm, type ContactError } from "../contact.ts";
import { isTurnstileFailure, turnstileHeader } from "../turnstile.ts";

// Server action for the Contact page form (#248, #851). Posts to POST /store/contact.
// The backend stores a ticket and emails staff. 201 {ok, ticket_number} is success even when
// the email cannot be sent. 429 when the visitor sent too many, 503 when the ticket could not
// be stored, 400 for a file that is too big or the wrong type, 403 `turnstile_failed` when the
// bot check failed (#34). The message and the file are never logged.

export interface ContactState {
  status: "idle" | "sent" | "invalid" | "failed" | "limited" | "unavailable" | "bot";
  errors?: Record<string, ContactError>;
  /** The ticket number, Latin digits, when the backend stored the message. */
  ticket?: string;
}

/** Bots fill every field; people never see this one. The backend checks it too. */
const HONEYPOT = "website";

async function attachmentOf(
  form: FormData,
): Promise<
  | { ok: true; file?: { filename: string; content_base64: string } }
  | { ok: false; error: ContactError }
> {
  const file = form.get("attachment");
  if (!(file instanceof File) || file.size === 0) return { ok: true };
  if (file.size > MAX_CONTACT_ATTACHMENT_BYTES) return { ok: false, error: "fileSize" };
  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.length > MAX_CONTACT_ATTACHMENT_BYTES) return { ok: false, error: "fileSize" };
  return {
    ok: true,
    file: { filename: file.name || "file", content_base64: bytes.toString("base64") },
  };
}

export async function sendContact(_prev: ContactState, form: FormData): Promise<ContactState> {
  if (form.get(HONEYPOT)) return { status: "sent" };
  const parsed = parseContactForm(form);
  const file = await attachmentOf(form);
  if (!parsed.ok || !file.ok) {
    return {
      status: "invalid",
      errors: {
        ...(parsed.ok ? {} : parsed.errors),
        ...(!file.ok ? { attachment: file.error } : {}),
      },
    };
  }
  try {
    // The shopper's IP (per-shopper rate limit), not the server's.
    const res = await medusa().client.fetch<{ ok?: boolean; ticket_number?: string }>(
      "/store/contact",
      {
        method: "POST",
        body: file.file ? { ...parsed.body, attachment: file.file } : parsed.body,
        headers: { ...(await backendClientHeaders()), ...turnstileHeader(form) },
      },
    );
    if (res?.ok !== true) return { status: "failed" };
    return res.ticket_number ? { status: "sent", ticket: res.ticket_number } : { status: "sent" };
  } catch (err) {
    const { status, message } = err as { status?: number; message?: string; code?: string };
    const code = (err as { code?: string }).code ?? "";
    const detail = `${code} ${message ?? ""}`;
    if (isTurnstileFailure(status, message)) return { status: "bot" };
    if (status === 400 && /file_too_large|larger than 5 MB/i.test(detail)) {
      return { status: "invalid", errors: { attachment: "fileSize" } };
    }
    if (status === 400 && /file_type|not allowed|cannot be accepted/i.test(detail)) {
      return { status: "invalid", errors: { attachment: "fileType" } };
    }
    console.error("contact POST failed", status ?? "no response");
    return { status: status === 429 ? "limited" : status === 503 ? "unavailable" : "failed" };
  }
}
