// When the CMS runs (issue 1303). Everything here fails closed: a missing or weak setting means
// "off", logged once, never "on with defaults".
//
// - PAYLOAD_ENABLED=on: this process may use Payload at all (later: the shop reads published
//   articles through the Local API).
// - PAYLOAD_ADMIN=on as well: this process serves the admin (/cms), the REST API (/cms/api) and
//   Payload's server functions. Only the separate `storefront-cms` container sets it (compose);
//   the shop container never does, so no request to the shop (not even a forwarded server action)
//   can reach the admin code.
// - Each admin request must also arrive on the CMS host (admin.<domain>; localhost in
//   development) and must not be a server action Next forwarded from another page.

type Env = Record<string, string | undefined>;

/** Why the settings are not good enough to run the CMS, or null when they are. */
export function cmsConfigProblem(
  env: Env,
  domains: readonly string[],
  production = env.NODE_ENV === "production",
): string | null {
  const secret = env.PAYLOAD_SECRET ?? "";
  if (secret.length < 32 || /^change-me/i.test(secret))
    return "PAYLOAD_SECRET must be at least 32 random characters, unique to this installation";
  if (!env.PAYLOAD_DATABASE_URL) return "PAYLOAD_DATABASE_URL is not set";
  const serverUrl = env.PAYLOAD_SERVER_URL ?? "";
  if (production) {
    if (!isAdminOrigin(serverUrl, domains))
      return "PAYLOAD_SERVER_URL must be https://admin.<a client domain or its subdomain>";
  } else if (serverUrl && !isLocalUrl(serverUrl)) {
    return "PAYLOAD_SERVER_URL must be empty or a localhost URL in development";
  }
  return null;
}

const STORAGE = [
  "PAYLOAD_S3_ENDPOINT",
  "PAYLOAD_S3_BUCKET",
  "PAYLOAD_S3_ACCESS_KEY_ID",
  "PAYLOAD_S3_SECRET_ACCESS_KEY",
  "PAYLOAD_S3_FILE_URL",
];

/**
 * What goes wrong with the CMS's images because storage settings are missing, or null. Without the
 * first four, images go to the container's own disk, which the next deploy replaces. In
 * development no setting at all is fine: the local disk is meant.
 */
export function cmsStorageProblem(
  env: Env,
  production = env.NODE_ENV === "production",
): string | null {
  const missing = STORAGE.filter((name) => !env[name]);
  if (missing.length === 0 || (!production && missing.length === STORAGE.length)) return null;
  const effect =
    missing.length === 1 && missing[0] === "PAYLOAD_S3_FILE_URL"
      ? "new images do not show, because their public address is not known"
      : "new images are saved in this container only and are LOST at the next deploy";
  return `${effect}. Not set: ${missing.join(", ")}`;
}

/** `https://admin.<host>` with nothing after it, where host is a client domain or a subdomain of
 * one (DOMAIN=staging.<domain> gives https://admin.staging.<domain>, so staging can rehearse). */
function isAdminOrigin(url: string, domains: readonly string[]): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" || parsed.origin !== url) return false;
  const host = parsed.hostname.toLowerCase();
  if (!host.startsWith("admin.") || parsed.port !== "") return false;
  const rest = host.slice("admin.".length);
  return domains.some((d) => rest === d || rest.endsWith(`.${d}`));
}

function isLocalUrl(url: string): boolean {
  try {
    return isLocalHost(new URL(url).host);
  } catch {
    return false;
  }
}

function isLocalHost(host: string): boolean {
  return /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host.toLowerCase());
}

const logged = new Set<string>();

function enabledWith(env: Env, domains: readonly string[]): boolean {
  if (env.PAYLOAD_ENABLED !== "on") return false;
  const problem = cmsConfigProblem(env, domains);
  if (problem && !logged.has(problem)) {
    logged.add(problem);
    console.error(`CMS is off: ${problem}`);
  }
  return problem === null;
}

/** Payload may be used by this process. */
export function cmsEnabled(env: Env = process.env, domains = siteDomains()): boolean {
  return enabledWith(env, domains);
}

/**
 * The shop's container reads published CMS content (issue 586): with its own read-only role
 * (infra/postgres/payload-shop.sql), so without the CMS's secret, and for the three readers in
 * lib/data only. The staff preview and everything of the admin need `cmsEnabled` and stay off.
 */
export function shopReadsCms(env: Env = process.env): boolean {
  return Boolean(env.CMS_SHOP_DATABASE_URL) && env.PAYLOAD_ADMIN !== "on";
}

/** This process runs the CMS's queued jobs. Not while a database upgrade keeps the shop closed. */
export function cmsRunsJobs(env: Env = process.env): boolean {
  return env.PAYLOAD_ADMIN === "on" && env.PAYLOAD_JOBS !== "off";
}

/** This process serves the CMS admin, REST API and server functions. */
export function cmsAdminEnabled(env: Env = process.env, domains = siteDomains()): boolean {
  return env.PAYLOAD_ADMIN === "on" && enabledWith(env, domains);
}

/**
 * Whether one admin/API request may be served: the switches are on, it came to the CMS host
 * (the host of PAYLOAD_SERVER_URL; localhost in development) and it is not a server action that
 * Next forwarded from another page.
 */
export function cmsAdminRequest(
  headers: Pick<Headers, "get">,
  env: Env = process.env,
  domains = siteDomains(),
): boolean {
  if (!cmsAdminEnabled(env, domains)) return false;
  if (headers.get("x-action-forwarded") !== null) return false;
  const host = (headers.get("host") ?? "").toLowerCase();
  if (env.NODE_ENV !== "production" && isLocalHost(host)) return true;
  try {
    return host !== "" && host === new URL(env.PAYLOAD_SERVER_URL ?? "").host;
  } catch {
    return false;
  }
}

/**
 * The paths the CMS container (PAYLOAD_ADMIN=on) answers; everything else is a 404 there, so no
 * shop page can be reached through it. /api/health is the container healthcheck; /_next/* never
 * reaches the proxy. Server actions are limited separately (payload/action-ids.ts).
 */
export function cmsContainerPath(pathname: string): boolean {
  return /^\/cms(?:\/|$)/.test(pathname) || pathname === "/api/health";
}

/** The client's domains (client.json), read lazily so this module stays cheap to import. */
export function siteDomains(): readonly string[] {
  try {
    return (JSON.parse(process.env.TN_SITE ?? "{}") as { domains?: string[] }).domains ?? [];
  } catch {
    return [];
  }
}
