/**
 * Google service account keys (issue 587). No imports, so the connector catalog can use it.
 */

/** A Search Console property: `sc-domain:<host>` or `https://<host>/` (an optional port). */
export const PROPERTY =
  /^(sc-domain:[a-z0-9-]+(\.[a-z0-9-]+)+|https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?\/)$/i;

export type ServiceAccount = { clientEmail: string; privateKey: string };

/** The parts of a Google service account JSON key that sign in. Null when it is not one. */
export function parseServiceAccount(raw: string | undefined): ServiceAccount | null {
  if (!raw) return null;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!json || typeof json !== "object") return null;
  const key = json as { type?: unknown; client_email?: unknown; private_key?: unknown };
  if (key.type !== "service_account") return null;
  if (typeof key.client_email !== "string" || !/^[^@\s]+@[^@\s]+$/.test(key.client_email)) {
    return null;
  }
  if (typeof key.private_key !== "string" || !key.private_key.includes("PRIVATE KEY")) return null;
  return { clientEmail: key.client_email, privateKey: key.private_key };
}
