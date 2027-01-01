import type { FetchLike } from "./medusa-auth.ts";

/** The shop on the sign-in page (issue 2369): its name, and its logo when it has one. */
export type LoginBrand = { name: string | null; logoUrl: string | null };

const NAME_MAX = 80;

function webAddress(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * `GET /admin/login-brand` → what the page shows. `dark` picks the logo drawn for a dark page.
 * Null when there is nothing to show, so the page stays as it was.
 */
export function parseLoginBrand(body: unknown, dark = false): LoginBrand | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const name =
    typeof b.name === "string" && b.name.trim() ? b.name.trim().slice(0, NAME_MAX) : null;
  const logoUrl = webAddress(dark ? b.logo_dark_url : b.logo_url) ?? webAddress(b.logo_url);
  return name || logoUrl ? { name, logoUrl } : null;
}

/** Read before sign-in; a slow or failing API only leaves the brand out. */
export async function loadLoginBrand(
  fetchImpl: FetchLike,
  origin: string,
  dark = false,
): Promise<LoginBrand | null> {
  try {
    const res = await fetchImpl(`${origin}/admin/login-brand`, {
      method: "GET",
      headers: { accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(3_000),
    });
    if (!res.ok) return null;
    return parseLoginBrand(await res.json(), dark);
  } catch {
    return null;
  }
}
