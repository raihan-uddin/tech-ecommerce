import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { recordAudit, type AuditActor } from "../audit/record";
import { INTEGRATIONS_MODULE } from "../../modules/integrations";
import type IntegrationsModuleService from "../../modules/integrations/service";
import { SHOP_SETTINGS_MODULE } from "../../modules/shop-settings";
import type ShopSettingsModuleService from "../../modules/shop-settings/service";
import { STAFF_RBAC_MODULE } from "../../modules/staff-rbac";
import type StaffRbacModuleService from "../../modules/staff-rbac/service";
import { accountOff } from "../../modules/staff-rbac/service";

/**
 * Cloudflare Access staff sync (owner, 18 Dec). The admin host sits behind Cloudflare Access;
 * instead of adding each staff email there by hand, the shop keeps one Access group in step:
 * active staff accounts and waiting (unexpired) invites are in it; switched-off, deleted and
 * cancelled ones are taken out.
 *
 * Safety: only emails this sync added itself (setting `cf_access_managed_emails`) are ever
 * removed. Emails someone put in the group by hand, such as the owner's own Cloudflare login,
 * and every non-email rule, are left as they are. The group is never emptied.
 */

export const MANAGED_KEY = "cf_access_managed_emails";
const API = "https://api.cloudflare.com/client/v4";

export type AccessRule = Record<string, unknown>;
export type AccessGroup = {
  name: string;
  include: AccessRule[];
  exclude?: AccessRule[];
  require?: AccessRule[];
};
export type CfConfig = { account_id: string; group_id: string; api_token: string };

const norm = (e: string) => e.trim().toLowerCase();

/** The address of an `{ email: { email } }` rule, else null. */
export function ruleEmail(rule: AccessRule): string | null {
  const inner = (rule as { email?: { email?: unknown } }).email;
  return inner && typeof inner.email === "string" ? norm(inner.email) : null;
}

export type SyncPlan = {
  include: AccessRule[];
  added: string[];
  removed: string[];
  managed: string[];
};

/**
 * What the group should become. `desired`: emails that must get through; `managed`: emails this
 * sync added before. Adds what is missing; removes only managed emails no longer desired.
 */
export function planSync(
  group: AccessGroup,
  desired: Iterable<string>,
  managed: Iterable<string>,
): SyncPlan {
  const want = new Set([...desired].map(norm).filter(Boolean));
  const ours = new Set([...managed].map(norm));
  const present = new Set(group.include.map(ruleEmail).filter((e): e is string => !!e));
  const removed = [...ours].filter((e) => present.has(e) && !want.has(e)).sort();
  const added = [...want].filter((e) => !present.has(e)).sort();
  const gone = new Set(removed);
  const include = [
    ...group.include.filter((r) => {
      const e = ruleEmail(r);
      return !e || !gone.has(e);
    }),
    ...added.map((email) => ({ email: { email } })),
  ];
  // Still ours: added now, or added before and still in the group and still wanted.
  const kept = [...ours].filter((e) => present.has(e) && want.has(e));
  return { include, added, removed, managed: [...new Set([...kept, ...added])].sort() };
}

async function cf<T>(fetchFn: typeof fetch, cfg: CfConfig, init?: RequestInit): Promise<T> {
  const res = await fetchFn(`${API}/accounts/${cfg.account_id}/access/groups/${cfg.group_id}`, {
    ...init,
    headers: { authorization: `Bearer ${cfg.api_token}`, "content-type": "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  const body = (await res.json().catch(() => null)) as { success?: boolean; result?: T } | null;
  if (!res.ok || !body?.success || !body.result) {
    throw new Error(`Cloudflare answered ${res.status}`);
  }
  return body.result;
}

/** Emails that should get through: staff accounts not switched off, and waiting invites. */
export async function desiredEmails(
  container: MedusaContainer,
  now = new Date(),
): Promise<string[]> {
  const userModule = container.resolve(Modules.USER);
  const users = await userModule.listUsers({}, { select: ["id", "email"] });
  const ids = users.map((u) => u.id);
  const security = ids.length
    ? await container
        .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
        .listStaffSecurities({ user_id: ids })
    : [];
  const off = new Set(security.filter((s) => accountOff(s)).map((s) => s.user_id));
  const invites = (
    await userModule.listInvites({}, { select: ["email", "expires_at", "accepted"] })
  ).filter((i) => !i.accepted);
  return [
    ...users.filter((u) => !off.has(u.id)).map((u) => u.email),
    ...invites.filter((i) => new Date(i.expires_at) > now).map((i) => i.email),
  ].map(norm);
}

// One sync at a time in this process (the backend runs as one instance). A sync asked for
// while one runs is run once more afterwards, so no change is missed.
let running: Promise<SyncOutcome> | null = null;
let again = false;

export type SyncOutcome = "not_configured" | "unchanged" | "updated" | "failed";

type SyncOptions = { actor?: AuditActor; fetchFn?: typeof fetch; now?: Date };

export async function syncAccessGroup(
  container: MedusaContainer,
  opts: SyncOptions = {},
): Promise<SyncOutcome> {
  if (running) {
    again = true;
    return running;
  }
  running = runSync(container, opts);
  try {
    return await running;
  } finally {
    running = null;
    if (again) {
      again = false;
      // Nobody waits for this run: its failure is logged here. Only the error's kind, because
      // a database error's text can hold an email address.
      void syncAccessGroup(container, opts).catch((e: unknown) =>
        container
          .resolve(ContainerRegistrationKeys.LOGGER)
          .error(`cloudflare access sync: the follow-up run failed (${(e as Error)?.name})`),
      );
    }
  }
}

async function runSync(
  container: MedusaContainer,
  { actor = { user_id: null, role: null }, fetchFn = fetch, now = new Date() }: SyncOptions,
): Promise<SyncOutcome> {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const config = await container
    .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
    .getConfig("cloudflare_access");
  if (!config) return "not_configured";
  if (process.env.ADMIN_ACCESS === "off") {
    // Harmless: the group is kept in step, ready for when Access is switched back on.
    logger.info(
      "cloudflare access sync: ADMIN_ACCESS=off, the admin is not behind Access; keeping the staff group in step anyway",
    );
  }
  const cfg = config.values as unknown as CfConfig;
  const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
  try {
    const [group, desired, stored] = await Promise.all([
      cf<AccessGroup>(fetchFn, cfg),
      desiredEmails(container, now),
      settings.getSetting<{ emails?: unknown }>(MANAGED_KEY),
    ]);
    const managed = Array.isArray(stored?.emails)
      ? stored.emails.filter((e): e is string => typeof e === "string")
      : [];
    const plan = planSync(group, desired, managed);
    if (!plan.added.length && !plan.removed.length) {
      if (plan.managed.join() !== managed.map(norm).sort().join()) {
        await saveManaged(settings, plan.managed);
      }
      return "unchanged";
    }
    if (!plan.include.length) {
      // An empty include would let nobody in (or be refused): never send it.
      logger.error("cloudflare access sync: refusing to empty the staff group");
      return "failed";
    }
    await cf(fetchFn, cfg, {
      method: "PUT",
      body: JSON.stringify({
        name: group.name,
        include: plan.include,
        ...(group.exclude ? { exclude: group.exclude } : {}),
        ...(group.require ? { require: group.require } : {}),
      }),
    });
    await saveManaged(settings, plan.managed);
    await recordAudit(container, {
      actor,
      action: "staff.access_sync",
      entity_type: "cloudflare_access",
      after: { added: plan.added.length, removed: plan.removed.length },
      source: actor.user_id ? "medusa" : "system",
    });
    return "updated";
  } catch (e) {
    // The message never holds the token: it is our own text with the status code.
    logger.error(`cloudflare access sync failed: ${(e as Error).message.slice(0, 120)}`);
    return "failed";
  }
}

async function saveManaged(settings: ShopSettingsModuleService, emails: string[]) {
  const [row] = await settings.listShopSettings({ key: MANAGED_KEY }, { take: 1 });
  // An array value is replaced, not merged, by updateShopSettings.
  if (row) await settings.updateShopSettings({ id: row.id, value: { emails } });
  else await settings.createShopSettings({ key: MANAGED_KEY, value: { emails } });
}

/** Fire and forget: a staff change never waits for, or fails on, Cloudflare. */
export function queueAccessSync(container: MedusaContainer, actor?: AuditActor) {
  void syncAccessGroup(container, actor ? { actor } : {}).catch(() => undefined);
}
