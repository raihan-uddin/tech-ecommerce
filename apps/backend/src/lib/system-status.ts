import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { INTEGRATIONS_MODULE } from "../modules/integrations";
import type IntegrationsModuleService from "../modules/integrations/service";
import { connectorDef } from "../modules/integrations/catalog";
import { allValues, isConfigured, type Values } from "../modules/integrations/service";
import { lastPurge, purgeConfigured } from "./cloudflare-purge";
import { brevoAccepts, type BrevoConfig } from "./email/brevo";
import { orderAlertRecipients } from "./email/order-emails";
import { emailOutbox } from "./email/outbox";
import { privateFilesWaiting } from "./private-files";
import { checkPostgres, checkRedis, withTimeout, type Check } from "./redis-check";
import { meili, meiliConfig } from "./search/meili";
import { strandedLinks } from "./stranded-links";

/** `unknown`: cannot be said now (no purge yet, or Redis, which remembers the last one, is down). */
export type PartState = Check | "unknown";

/** Each check gives up after this long. */
export const CHECK_MS = 3000;
/** An answer is used again for this long, so reloading the page asks no service again. */
export const KEEP_MS = 30_000;

export type SystemStatus = {
  checked_at: string;
  parts: Record<"database" | "redis" | "search" | "email" | "storage" | "purge", PartState>;
  /** When Cloudflare was last asked to drop pages, and when that last failed. */
  purge: { last_at: string | null; last_failed_at: string | null };
  /** The email service is in test mode: it accepts emails and delivers none. */
  email_test_mode: boolean;
  /** The saved key cannot be decrypted with the key the server has now: no email goes out. */
  email_key_unreadable: boolean;
  /** Someone in the shop gets the emails about new orders (issue 2135); null: could not be read. */
  order_alerts: boolean | null;
  /** null: the numbers could not be read. */
  emails: Awaited<ReturnType<typeof emailOutbox>> | null;
  /** Deleted stock locations a sales channel is still linked to, by name; null: not known. */
  deleted_locations_linked: string[] | null;
  /** Files that wait for more than a day to be deleted; null: could not be read. */
  private_files: number | null;
};

/** Whatever goes wrong is "down": the reason can hold an address and is not for this page. */
const answers = async (work: (signal: AbortSignal) => Promise<boolean>): Promise<Check> => {
  try {
    return (await withTimeout(work(AbortSignal.timeout(CHECK_MS)), CHECK_MS)) ? "ok" : "down";
  } catch {
    return "down";
  }
};

/** The index the shop searches answers, with the key the backend uses. */
function checkSearch(): Promise<Check> | Check {
  const cfg = meiliConfig();
  if (!cfg) return "not_configured";
  const path = `/indexes/${encodeURIComponent(cfg.index)}/documents?limit=1&fields=id`;
  return answers(async (signal) => !!(await meili(cfg, "GET", path, undefined, signal)));
}

/**
 * The email service accepts the saved key. Nothing is sent. `unknown`: the database did not give
 * the key in time, so the service was not asked. `down` with `keyUnreadable`: it did, but the key
 * was encrypted with another key than the server has now.
 */
async function checkEmail(
  scope: MedusaContainer,
): Promise<{ state: PartState; testMode: boolean; keyUnreadable: boolean }> {
  let cfg: BrevoConfig | null | undefined;
  let keyUnreadable = false;
  const state = await answers(async (signal) => {
    const integrations = scope.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
    const row = await integrations.getRow("email");
    let values: Values;
    try {
      values = allValues(row);
    } catch {
      keyUnreadable = true;
      return false;
    }
    cfg = isConfigured(connectorDef("email")!, values) ? (values as unknown as BrevoConfig) : null;
    return !!cfg && brevoAccepts(cfg, signal);
  });
  return {
    state: cfg || keyUnreadable ? state : cfg === null ? "not_configured" : "unknown",
    testMode: cfg?.mode === "sandbox",
    keyUnreadable,
  };
}

/** Both buckets answer "no such file" for a file that never exists: reachable, and the keys fit. */
function checkStorage(scope: MedusaContainer): Promise<Check> | Check {
  if (!process.env.S3_BUCKET) return "not_configured";
  return answers(async (signal) => {
    const files = scope.resolve(Modules.FILE);
    const asked = ["system-status-check", "private/system-status-check"].map(async (key) => {
      const res = await fetch((await files.retrieveFile(key)).url, { signal });
      return res.status === 404 && (await res.text()).includes("NoSuchKey");
    });
    return (await Promise.all(asked)).every(Boolean);
  });
}

async function look(scope: MedusaContainer): Promise<SystemStatus> {
  const none = { at: null, failed_at: null };
  const [
    database,
    redis,
    search,
    email,
    storage,
    purge,
    order_alerts,
    emails,
    stranded,
    private_files,
  ] = await Promise.all([
    checkPostgres(scope.resolve(ContainerRegistrationKeys.PG_CONNECTION)),
    checkRedis(),
    checkSearch(),
    checkEmail(scope),
    checkStorage(scope),
    purgeConfigured() ? withTimeout(lastPurge(), CHECK_MS).catch(() => none) : null,
    withTimeout(orderAlertRecipients(scope), CHECK_MS).then(
      (to) => to.length > 0,
      () => null,
    ),
    withTimeout(emailOutbox(scope), CHECK_MS).catch(() => null),
    withTimeout(strandedLinks(scope), CHECK_MS).catch(() => null),
    withTimeout(privateFilesWaiting(scope), CHECK_MS).catch(() => null),
  ]);
  return {
    checked_at: new Date().toISOString(),
    parts: {
      database,
      redis,
      search,
      email: email.state,
      storage,
      purge: !purge
        ? "not_configured"
        : !purge.at
          ? "unknown"
          : purge.at === purge.failed_at
            ? "down"
            : "ok",
    },
    purge: { last_at: purge?.at ?? null, last_failed_at: purge?.failed_at ?? null },
    email_test_mode: email.testMode,
    email_key_unreadable: email.keyUnreadable,
    order_alerts,
    emails,
    deleted_locations_linked: stranded && [
      ...new Set(stranded.filter((l) => l.left_module === "sales_channel").map((l) => l.name)),
    ],
    private_files,
  };
}

let kept: { at: number; status: Promise<SystemStatus> } | undefined;

/** The state of the shop's parts, all asked at the same time; the answer is kept for `KEEP_MS`. */
export function systemStatus(scope: MedusaContainer, now = Date.now()): Promise<SystemStatus> {
  if (!kept || now - kept.at >= KEEP_MS) {
    const status = look(scope);
    kept = { at: now, status };
    status.catch(() => (kept = undefined));
  }
  return kept.status;
}

/** Tests only. */
export const forgetSystemStatus = () => void (kept = undefined);
