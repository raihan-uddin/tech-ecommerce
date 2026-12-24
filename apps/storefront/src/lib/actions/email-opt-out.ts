"use server";

import { BackendError, ipHeaders, post } from "../auth-session.ts";
import { isStopToken, type StopState, type StopTopic } from "../email-opt-out.ts";

/**
 * The buttons on /email-preferences (issues 1738, 1718): stop, or turn on again, the kind of email
 * the link came from. No sign-in, and the shopper's session is not sent: the link is about an
 * address, not an account.
 */
export async function setEmails(_prev: StopState, form: FormData): Promise<StopState> {
  const raw = form.get("token");
  const token = typeof raw === "string" ? raw : "";
  if (!isStopToken(token)) return { status: "incomplete" };
  const action = form.get("action") === "start" ? "start" : "stop";
  try {
    const { topic } = await post<{ ok: true; topic: StopTopic }>(
      "/store/email-opt-out",
      { token, action },
      await ipHeaders(),
    );
    return { status: action === "stop" ? "stopped" : "started", topic };
  } catch (err) {
    if (err instanceof BackendError) {
      if (err.status === 400) return { status: "dead" };
      if (err.status === 429) return { status: "rate", minutes: err.minutes };
    }
    // Never the token.
    console.error("email opt-out failed", err instanceof BackendError ? err.status : "no answer");
    return { status: "error" };
  }
}
