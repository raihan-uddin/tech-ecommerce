import { createHash } from "node:crypto";
import { NotificationStatus } from "@medusajs/framework/utils";

/**
 * Emails whose sending was cut off: the worker stopped, or Brevo did not answer, and nobody
 * knows whether the email went out. `data._sending` on the notification row says since when;
 * a row that is still `pending` was cut off in its first try. No column of our own.
 */
export type SendMarks = {
  /** Which try this is; missing = the first. */
  _attempts?: number;
  /** ISO time of the try whose outcome is not known; null once it is. */
  _sending?: string | null;
  [key: string]: unknown;
};

type Row = { status: string; created_at: string | Date; data?: unknown };

/** One try takes seconds (Brevo gets 15). After this long, whoever was sending is gone. */
const GONE_MS = 4 * 60 * 1000;
/** Brevo remembers a key for 30 minutes; with a margin for the time a send takes. */
export const KEY_MS = 25 * 60 * 1000;

/**
 * - `null`: not cut off.
 * - `wait`: someone may still be sending it.
 * - `repeat`: send with the same key. Brevo sends it only if it did not before.
 * - `unknown`: Brevo no longer knows the key, so sending again could send it twice.
 */
export function interrupted(row: Row, now: Date): null | "wait" | "repeat" | "unknown" {
  const since =
    (row.data as SendMarks | null)?._sending ??
    (row.status === NotificationStatus.PENDING ? row.created_at : null);
  if (!since) return null;
  const age = now.getTime() - new Date(since).getTime();
  return age < GONE_MS ? "wait" : age < KEY_MS ? "repeat" : "unknown";
}

/**
 * Brevo's idempotency key for this try of this email: the same after a crash, another one for
 * the next try, so an email Brevo refused can be sent later. Shaped as a UUID, as Brevo asks.
 */
export function sendKey(n: { idempotency_key?: string | null; data?: unknown }) {
  if (!n.idempotency_key) return undefined;
  const attempt = (n.data as SendMarks | null)?._attempts ?? 1;
  const hex = createHash("sha256").update(`${n.idempotency_key}#${attempt}`).digest("hex");
  return hex.replace(
    /^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/,
    (_, a, b, c, d, e) => `${a}-${b}-4${c}-8${d}-${e}`,
  );
}
