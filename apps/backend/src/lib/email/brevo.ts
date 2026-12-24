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
  /** Files sent with the email (issue 603): Brevo's `attachment`, base64 content. */
  attachments?: { name: string; content: Buffer }[];
  /** Email headers of our own (issue 1738: List-Unsubscribe), Brevo's `headers`. */
  headers?: Record<string, string>;
};

type Fetch = typeof fetch;

function headers(cfg: BrevoConfig): Record<string, string> {
  return {
    "api-key": cfg.api_key,
    accept: "application/json",
    "content-type": "application/json",
    // Sandbox: Brevo validates the request and drops the email (nothing is delivered).
    ...(cfg.mode === "sandbox" && { "X-Sib-Sandbox": "drop" }),
  };
}

async function failure(res: Response, action: string): Promise<Error> {
  let detail = "";
  try {
    // Brevo's `code` only: its `message` can quote the recipient's address (PII in logs).
    const body = (await res.json()) as { code?: unknown };
    detail = typeof body.code === "string" ? body.code.slice(0, 50) : "";
  } catch {
    // non-JSON error body
  }
  return new Error(`Brevo ${action} failed (HTTP ${res.status}${detail ? `, ${detail}` : ""})`);
}

/** Sends one email; returns Brevo's message id. */
export async function sendBrevoEmail(
  cfg: BrevoConfig,
  msg: EmailMessage,
  fetchImpl: Fetch = fetch,
): Promise<{ messageId: string }> {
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
      ...(msg.headers && { headers: msg.headers }),
      ...(msg.attachments?.length && {
        attachment: msg.attachments.map((a) => ({
          name: a.name,
          content: a.content.toString("base64"),
        })),
      }),
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw await failure(res, "send");
  const body = (await res.json()) as { messageId?: string };
  return { messageId: body.messageId ?? "" };
}
