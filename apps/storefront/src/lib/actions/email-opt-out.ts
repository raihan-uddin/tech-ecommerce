"use server";

import { BackendError, ipHeaders, post } from "../auth-session.ts";
import { isStopToken, type StopState, type StopTopic } from "../email-opt-out.ts";

/**
 * The button on /email-preferences (issues 1738, 1718): stops the kind of email the link came
 * from or, right after that, takes that very stop back. No sign-in, and the shopper's session is
 * not sent: the link is about an address, not an account.
 */
export async function setEmails(prev: StopState, form: FormData): Promise<StopState> {
  const stopped =
    prev.status === "stopped"
      ? { topic: prev.topic, undo: prev.undo }
      : prev.status === "error" || prev.status === "rate"
        ? prev.stopped
        : undefined;
  const raw = stopped ? stopped.undo : form.get("token");
  const token = typeof raw === "string" ? raw : "";
  if (!isStopToken(token)) return { status: "incomplete" };
  try {
    const res = await post<{ ok: true; topic: StopTopic; undo: string }>(
      "/store/email-opt-out",
      { token, action: stopped ? "undo" : "stop" },
      await ipHeaders(),
    );
    return stopped
      ? { status: "undone", topic: stopped.topic }
      : { status: "stopped", topic: res.topic, undo: res.undo };
  } catch (err) {
    if (err instanceof BackendError) {
      if (err.status === 400) return { status: stopped ? "late" : "dead" };
      if (err.status === 429) return { status: "rate", minutes: err.minutes, stopped };
    }
    // Never the token.
    console.error("email opt-out failed", err instanceof BackendError ? err.status : "no answer");
    return { status: "error", stopped };
  }
}
