// On its own: the order emails need it, and invite-email.ts imports them.

/**
 * A page of the admin app: the admin host (`admin.<shop domain>`, the Caddy and Cloudflare
 * Access layout) under `/app`, with `?token=` when there is one. Locally (a localhost shop) the backend serves the
 * admin itself. Null without a shop address.
 */
export function adminAppUrl(env: NodeJS.ProcessEnv, path: string, token?: string): string | null {
  let shop: URL;
  try {
    shop = new URL(env.STOREFRONT_URL ?? "");
  } catch {
    return null;
  }
  const host = shop.hostname.replace(/^www\./, "");
  const local = host === "localhost" || host === "127.0.0.1";
  const base = local
    ? (env.MEDUSA_BACKEND_URL ?? "http://localhost:9000")
    : `https://admin.${host}`;
  const url = new URL(`/app${path}`, base);
  if (token) url.searchParams.set("token", token);
  return url.href;
}
