import type { Logger, MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import {
  recordAudits,
  recordAuditStep,
  type AuditActor,
  type AuditInput,
} from "../../lib/audit/record";
import {
  followRedirectTarget,
  planRedirectSync,
  redirectLoops,
  type RedirectPair,
  type RedirectRow,
} from "../../lib/redirects";
import { revalidateStorefront } from "../../lib/settings/revalidate";
import { REDIRECT_MODULE } from "../../modules/redirect";
import type RedirectModuleService from "../../modules/redirect/service";

// Redirects admin (issue 261, `content.publish`) and automatic slug-change sync (issue 852).
// Every write keeps the table at one hop with no loops and records an audit entry.

export const REDIRECT_FIELDS = ["id", "from_path", "to_path", "type", "created_at"] as const;
/** Most rules one installation keeps (the storefront loads them all). */
export const MAX_REDIRECTS = 5000;

type Row = RedirectRow;
/** A rule as the audit log and the API show it: a 410 rule has no `to_path`. */
type AnyRow = { id: string; from_path: string; to_path: string | null; type: string };
const pick = (r: Omit<AnyRow, "type"> & { type?: string }): AnyRow => ({
  id: r.id,
  from_path: r.from_path,
  to_path: r.to_path ?? null,
  type: r.type ?? "301",
});
const only301 = (rows: AnyRow[]): Row[] =>
  rows.filter((r) => r.type !== "410" && r.to_path).map((r) => r as Row);

const redirects = (c: MedusaContainer) => c.resolve<RedirectModuleService>(REDIRECT_MODULE);

/** Drops the storefront's cached redirect list. Best effort: never fails the write. */
export async function notifyRedirectsChanged(container: MedusaContainer): Promise<void> {
  try {
    const logger = container.resolve<Logger>(ContainerRegistrationKeys.LOGGER);
    await revalidateStorefront(["redirects"], logger);
  } catch (err) {
    console.warn(`[redirects] revalidate skipped: ${(err as Error).name}`);
  }
}

const revalidateRedirectsStep = createStep(
  "revalidate-storefront-redirects",
  async (_input: Record<string, never>, { container }) => {
    await notifyRedirectsChanged(container);
    return new StepResponse(undefined);
  },
);

type CreateInput = {
  data: { from_path: string; to_path?: string | undefined; type?: "301" | "410" | undefined };
  actor: AuditActor;
};

type Undo = { createdId: string; reverted: { id: string; to_path: string }[] };

type CreateStepOut = {
  redirect: AnyRow;
  collapsed: { before: AnyRow; after: AnyRow }[];
};

const createRedirectStep = createStep(
  "create-redirect",
  async ({ data }: CreateInput, { container }): Promise<StepResponse<CreateStepOut, Undo>> => {
    const svc = redirects(container);
    const rows = (await svc.listRedirects(
      {},
      { select: ["id", "from_path", "to_path", "type"], take: MAX_REDIRECTS + 1 },
    )) as AnyRow[];
    // Chains and loops are about 301 rules only: a 410 rule has no target.
    const all = only301(rows);
    const invalid = (message: string) => new MedusaError(MedusaError.Types.INVALID_DATA, message);
    if (rows.length >= MAX_REDIRECTS) throw invalid("The redirect list is full.");
    if (rows.some((r) => r.from_path === data.from_path)) {
      throw invalid("This old path already has a redirect or a 'gone' rule. Delete it first.");
    }
    if (data.type === "410") {
      const gone = await svc.createRedirects({
        from_path: data.from_path,
        to_path: null,
        type: "410",
      });
      const out410: CreateStepOut = { redirect: pick(gone), collapsed: [] };
      return new StepResponse(out410, { createdId: gone.id, reverted: [] as Undo["reverted"] });
    }
    if (!data.to_path) throw invalid("Enter the new path.");
    if (redirectLoops(all, data.from_path, data.to_path)) {
      throw invalid("This redirect would make a loop with the ones already saved.");
    }
    // Collapse chains to one hop (issue 852): if B → C already exists, A → B is stored as A → C;
    // if X → A already exists, X is updated to point directly to the final target.
    const byFrom = new Map(all.map((r) => [r.from_path, r]));
    const finalTo = followRedirectTarget(byFrom, data.to_path, data.from_path);
    const incoming = all.filter((r) => r.to_path === data.from_path);
    const collapsed: { before: AnyRow; after: AnyRow }[] = [];
    for (const prev of incoming) {
      const updated = await svc.updateRedirects({ id: prev.id, to_path: finalTo });
      collapsed.push({ before: pick(prev), after: pick(updated) });
    }
    const row = await svc.createRedirects({
      from_path: data.from_path,
      to_path: finalTo,
      type: "301",
    });
    const out: CreateStepOut = { redirect: pick(row), collapsed };
    return new StepResponse(out, {
      createdId: row.id,
      reverted: collapsed.map((c) => ({ id: c.before.id, to_path: c.before.to_path ?? "" })),
    });
  },
  async (undo, { container }) => {
    if (!undo) return;
    const svc = redirects(container);
    if (undo.createdId) await svc.deleteRedirects(undo.createdId);
    for (const prev of undo.reverted) {
      await svc.updateRedirects({ id: prev.id, to_path: prev.to_path });
    }
  },
);

const auditCollapsedStep = createStep(
  "audit-collapsed-redirects",
  async (
    { collapsed, actor }: { collapsed: { before: AnyRow; after: AnyRow }[]; actor: AuditActor },
    { container },
  ) => {
    if (!collapsed.length) return new StepResponse(undefined);
    await recordAudits(
      container,
      actor,
      collapsed.map((c) => ({
        action: "redirect.update",
        entity_type: "redirect",
        entity_id: c.after.id,
        before: c.before,
        after: c.after,
      })),
    );
    return new StepResponse(undefined);
  },
);

export const createRedirectWorkflow = createWorkflow("create-redirect", (input: CreateInput) => {
  const created = createRedirectStep(input);
  recordAuditStep(
    transform({ input, created }, ({ input, created }) => ({
      actor: input.actor,
      action: "redirect.create",
      entity_type: "redirect",
      entity_id: created.redirect.id,
      after: created.redirect,
    })),
  );
  auditCollapsedStep(
    transform({ input, created }, ({ input, created }) => ({
      collapsed: created.collapsed,
      actor: input.actor,
    })),
  );
  // After the audits, so a failed audit rolls the write back and does not refresh the cache.
  revalidateRedirectsStep({});
  return new WorkflowResponse(transform({ created }, ({ created }) => created.redirect));
});

type DeleteInput = { id: string; actor: AuditActor };

const deleteRedirectStep = createStep(
  "delete-redirect",
  async ({ id }: DeleteInput, { container }) => {
    const before = pick(await redirects(container).retrieveRedirect(id));
    await redirects(container).softDeleteRedirects(id);
    return new StepResponse(before, id);
  },
  async (id, { container }) => {
    if (id) await redirects(container).restoreRedirects(id);
  },
);

export const deleteRedirectWorkflow = createWorkflow("delete-redirect", (input: DeleteInput) => {
  const before = deleteRedirectStep(input);
  recordAuditStep(
    transform({ input, before }, ({ input, before }) => ({
      actor: input.actor,
      action: "redirect.delete",
      entity_type: "redirect",
      entity_id: input.id,
      before,
    })),
  );
  revalidateRedirectsStep({});
  return new WorkflowResponse(before);
});

export interface SlugRedirectUndo {
  createdIds: string[];
  updated: Row[];
  deletedIds: string[];
}

/**
 * Applies automatic slug-change redirects and live-path removals directly against the single
 * `redirect` table (issue 852), collapsing chains to one hop, breaking loops, and writing an
 * audit entry for every create, update, and delete. Returns undo data for workflow compensation.
 */
export async function syncSlugRedirects(
  container: MedusaContainer,
  input: {
    moves: readonly RedirectPair[];
    livePaths: readonly string[];
    actor: AuditActor;
  },
): Promise<SlugRedirectUndo | undefined> {
  if (!input.moves.length && !input.livePaths.length) return undefined;
  const svc = redirects(container);
  const everything = (await svc.listRedirects(
    {},
    { select: ["id", "from_path", "to_path", "type"], take: MAX_REDIRECTS + 1 },
  )) as AnyRow[];
  const existing = only301(everything);
  const plan = planRedirectSync(existing, input.moves, input.livePaths);
  // A "gone" (410) rule on a path that is live again, or that a new move now claims, is replaced
  // (issue 517): the page exists, or the move says where it went.
  const claimed = new Set([...input.livePaths, ...plan.toCreate.map((c) => c.from_path)]);
  const goneToDelete = everything.filter((r) => r.type === "410" && claimed.has(r.from_path));
  if (
    !plan.toDelete.length &&
    !plan.toUpdate.length &&
    !plan.toCreate.length &&
    !goneToDelete.length
  ) {
    return undefined;
  }

  const undo: SlugRedirectUndo = { createdIds: [], updated: [], deletedIds: [] };
  const audits: Omit<AuditInput, "actor">[] = [];
  const source: AuditInput["source"] = input.actor.user_id ? "medusa" : "system";

  try {
    // 1. Soft-delete live-path / cycle rows first so unique `from_path` slots are freed.
    const deleting: AnyRow[] = [
      ...plan.toDelete.map((r) => pick({ ...r, type: "301" })),
      ...goneToDelete.map(pick),
    ];
    if (deleting.length) {
      const ids = deleting.map((r) => r.id);
      await svc.softDeleteRedirects(ids);
      undo.deletedIds.push(...ids);
      for (const row of deleting) {
        audits.push({
          action: "redirect.delete",
          entity_type: "redirect",
          entity_id: row.id,
          before: row,
          source,
        });
      }
    }

    // 2. Collapse chains / update targets in place.
    for (const item of plan.toUpdate) {
      const updated = await svc.updateRedirects({ id: item.before.id, to_path: item.to_path });
      const after = pick(updated);
      undo.updated.push(pick({ ...item.before, type: "301" }) as Row);
      audits.push({
        action: "redirect.update",
        entity_type: "redirect",
        entity_id: after.id,
        before: pick({ ...item.before, type: "301" }),
        after,
        source,
      });
    }

    // 3. Create new redirects (respecting MAX_REDIRECTS cap).
    const remainingRoom = Math.max(0, MAX_REDIRECTS - (everything.length - deleting.length));
    const toInsert = plan.toCreate.slice(0, remainingRoom);
    const dropped = plan.toCreate.slice(remainingRoom);
    if (dropped.length) {
      const message =
        `[redirects] cap of ${MAX_REDIRECTS} reached; dropped ${dropped.length} automatic ` +
        `redirect(s): ${dropped.map((d) => `${d.from_path} -> ${d.to_path}`).join(", ")}`;
      try {
        container.resolve<Logger>(ContainerRegistrationKeys.LOGGER).warn(message);
      } catch {
        console.warn(message);
      }
    }
    if (toInsert.length) {
      const created = await svc.createRedirects(
        toInsert.map((r) => ({ ...r, type: "301" as const })),
      );
      for (const row of created) {
        const after = pick(row);
        undo.createdIds.push(after.id);
        audits.push({
          action: "redirect.create",
          entity_type: "redirect",
          entity_id: after.id,
          after,
          source,
        });
      }
    }

    if (audits.length) {
      await recordAudits(container, input.actor, audits);
      await notifyRedirectsChanged(container);
    }
    return undo;
  } catch (err) {
    // A throwing hook step receives no compensation payload from Medusa, so undo every redirect
    // write made so far before rethrowing (PR 1040 review).
    await undoSlugRedirects(container, undo);
    throw err;
  }
}

/** Reverses a `syncSlugRedirects` call during workflow compensation. */
export async function undoSlugRedirects(
  container: MedusaContainer,
  undo: SlugRedirectUndo | undefined,
): Promise<void> {
  if (!undo) return;
  const changed = undo.createdIds.length + undo.updated.length + undo.deletedIds.length > 0;
  if (!changed) return;
  const svc = redirects(container);
  if (undo.createdIds.length) await svc.deleteRedirects(undo.createdIds);
  for (const prev of undo.updated) {
    await svc.updateRedirects({ id: prev.id, to_path: prev.to_path });
  }
  if (undo.deletedIds.length) await svc.restoreRedirects(undo.deletedIds);
  await notifyRedirectsChanged(container);
}

type SyncInput = Parameters<typeof syncSlugRedirects>[1];

/** `syncSlugRedirects` as a workflow step, undone when a later step fails (issue 1126). */
export const syncSlugRedirectsStep = createStep(
  "sync-slug-redirects",
  async (input: SyncInput, { container }) =>
    new StepResponse(undefined, await syncSlugRedirects(container, input)),
  async (undo, { container }) => {
    await undoSlugRedirects(container, undo);
  },
);
