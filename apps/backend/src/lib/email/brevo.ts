/**
 * Brevo transactional email API (free tier, #487). Only two calls: send and account check.
 * Values come from the `email` connector (integrations module); the API key is never logged
 * and never part of an error message.
 */

export const BREVO_API = "https://api.brevo.com/v3";

export type BrevoConfig = {
  api_key: string;
  mode: "sandbox" | "live";
  from_email: string;
  from_name: string;
  reply_to?: string;
};

export type EmailMessage = {
  to: { email: string; name?: string }[];
  subject: string;
  html: string;
  text: string;
  tags?: string[];
  /**
   * A UUID. Brevo sends one email per key and refuses a second request with it for 30 minutes
   * (developers.brevo.com/docs/heterogenous-versions-batch-emails): that answer counts as sent.
   */
  idempotency_key?: string;
  /** Files sent with the email (issue 603): Brevo's `attachment`, base64 content. */
  attachments?: { name: string; content: Buffer }[];
  /**
   * The one-click unsubscribe headers (RFC 8058) of a review or alert email (issue 1738): the
   * shop's address and the email's stop token (lib/email-opt-out.ts). The address in the header
   * is built here; no other header can be set.
   */
  unsubscribe?: { store_url: string; token: string };
};

type Fetch = typeof fetch;

/** Brevo did not answer, so the email may have gone out or not. */
export class BrevoOutcomeUnknown extends Error {}

/** Network errors from before the request left: nothing was sent. */
const NOT_SENT = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);
/** A gateway in between lost the answer, or Brevo is still busy with the same request. */
const NO_CLEAR_ANSWER = new Set([502, 504]);

function headers(cfg: BrevoConfig): Record<string, string> {
  return {
    "api-key": cfg.api_key,
    accept: "application/json",
    "content-type": "application/json",
    // Sandbox: Brevo validates the request and drops the email (nothing is delivered).
    ...(cfg.mode === "sandbox" && { "X-Sib-Sandbox": "drop" }),
  };
}

/** Brevo's `code` only: its `message` can quote the recipient's address (PII in logs). */
async function errorCode(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { code?: unknown };
    return typeof body.code === "string" ? body.code.slice(0, 50) : "";
  } catch {
    return ""; // non-JSON error body
  }
}

/** The storefront route a mail app posts to. Its query is masked in the proxy's log. */
const ONE_CLICK_PATH = "/api/email-opt-out";

function unsubscribeHeaders({ store_url, token }: NonNullable<EmailMessage["unsubscribe"]>) {
  const url = new URL(ONE_CLICK_PATH, store_url);
  // RFC 8058 wants https; an http shop is a local one, where only the link in the text is used.
  if (url.protocol !== "https:") return {};
  url.searchParams.set("token", token);
  return {
    "List-Unsubscribe": `<${url.href}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}

/**
 * Sends one email; returns Brevo's message id (empty when Brevo already had this
 * `idempotency_key`). Throws BrevoOutcomeUnknown when nobody can say whether it was sent.
 */
export async function sendBrevoEmail(
  cfg: BrevoConfig,
  msg: EmailMessage,
  fetchImpl: Fetch = fetch,
): Promise<{ messageId: string }> {
  const extra = {
    ...(msg.unsubscribe && unsubscribeHeaders(msg.unsubscribe)),
    // Brevo reads the key from the body's `headers`, not from an HTTP header.
    ...(msg.idempotency_key && { idempotencyKey: msg.idempotency_key }),
  };
  const res = await fetchImpl(`${BREVO_API}/smtp/email`, {
    method: "POST",
    headers: headers(cfg),
    body: JSON.stringify({
      sender: { email: cfg.from_email, name: cfg.from_name },
      to: msg.to,
      ...(cfg.reply_to && { replyTo: { email: cfg.reply_to } }),
      subject: msg.subject,
      htmlContent: msg.html,
      textContent: msg.text,
      ...(msg.tags?.length && { tags: msg.tags }),
      ...((msg.unsubscribe || msg.idempotency_key) && { headers: extra }),
      ...(msg.attachments?.length && {
        attachment: msg.attachments.map((a) => ({
          name: a.name,
          content: a.content.toString("base64"),
        })),
      }),
    }),
    signal: AbortSignal.timeout(15_000),
  }).catch((err: Error & { cause?: { code?: string } }) => {
    if (NOT_SENT.has(err.cause?.code ?? "")) throw err;
    throw new BrevoOutcomeUnknown(`Brevo did not answer (${err.name})`);
  });
  if (!res.ok) {
    const code = await errorCode(res);
    if (msg.idempotency_key && code === "duplicate_parameter") return { messageId: "" };
    const text = `Brevo send failed (HTTP ${res.status}${code ? `, ${code}` : ""})`;
    if (NO_CLEAR_ANSWER.has(res.status) || code === "duplicate_request") {
      throw new BrevoOutcomeUnknown(text);
    }
    throw new Error(text);
  }
  // Accepted: an answer that breaks off here is no reason to send it again.
  const body = (await res.json().catch(() => ({}))) as { messageId?: string };
  return { messageId: body.messageId ?? "" };
}

/** Whether Brevo answers and accepts the key. Sends nothing; the account it answers is not read. */
export async function brevoAccepts(cfg: BrevoConfig, signal: AbortSignal): Promise<boolean> {
  const res = await fetch(`${BREVO_API}/account`, {
    headers: { "api-key": cfg.api_key, accept: "application/json" },
    signal,
  });
  await res.body?.cancel();
  return res.ok;
}
