import type { MedusaContainer } from "@medusajs/framework/types";
import { MedusaError } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAudits, type AuditActor } from "../../lib/audit/record";
import {
  planRedirectImport,
  type ExistingRule,
  type ImportPlan,
  type ImportRow,
} from "../../lib/redirects-import";
import { REDIRECT_MODULE } from "../../modules/redirect";
import type RedirectModuleService from "../../modules/redirect/service";
import { MAX_REDIRECTS, notifyRedirectsChanged } from "./redirect-admin";

// CSV import of redirects (issue 517, `content.publish`). The rows are checked by
// `planRedirectImport` (the same rules as the admin form); the accepted ones are written together,
// the refused ones are only reported. Every created or re-pointed rule has its own audit entry.

export type ImportReport = {
  created: number;
  gone: number;
  updated: number;
  errors: ImportPlan["errors"];
};

const svc = (c: MedusaContainer) => c.resolve<RedirectModuleService>(REDIRECT_MODULE);

/** Reads what is saved and plans the import. Writes nothing: also used for the preview. */
export async function planImport(
  container: MedusaContainer,
  rows: readonly ImportRow[],
  locales: readonly string[],
): Promise<{ plan: ImportPlan; existing: ExistingRule[] }> {
  const existing = (await svc(container).listRedirects(
    {},
    { select: ["id", "from_path", "to_path", "type"], take: MAX_REDIRECTS + 1 },
  )) as ExistingRule[];
  const plan = planRedirectImport(
    existing,
    rows,
    locales,
    Math.max(0, MAX_REDIRECTS - existing.length),
  );
  return { plan, existing };
}

export const reportOf = (plan: ImportPlan): ImportReport => ({
  created: plan.create.filter((c) => c.type === "301").length,
  gone: plan.create.filter((c) => c.type === "410").length,
  updated: plan.update.length,
  errors: plan.errors,
});

type Input = { rows: ImportRow[]; locales: string[]; actor: AuditActor };
type Undo = { createdIds: string[]; reverted: { id: string; to_path: string }[] };

const importStep = createStep(
  "import-redirects",
  async ({ rows, locales, actor }: Input, { container }) => {
    const { plan } = await planImport(container, rows, locales);
    const undo: Undo = { createdIds: [], reverted: [] };
    try {
      const audits: Parameters<typeof recordAudits>[2] = [];
      const source = actor.user_id ? ("medusa" as const) : ("system" as const);
      for (const u of plan.update) {
        const after = await svc(container).updateRedirects({ id: u.id, to_path: u.to_path });
        undo.reverted.push({ id: u.id, to_path: u.before });
        audits.push({
          action: "redirect.update",
          entity_type: "redirect",
          entity_id: u.id,
          before: { id: u.id, from_path: u.from_path, to_path: u.before, type: "301" },
          after: { id: u.id, from_path: after.from_path, to_path: after.to_path, type: "301" },
          source,
        });
      }
      if (plan.create.length) {
        const created = await svc(container).createRedirects(
          plan.create.map((c) => ({ from_path: c.from_path, to_path: c.to_path, type: c.type })),
        );
        for (const row of created) {
          undo.createdIds.push(row.id);
          audits.push({
            action: "redirect.create",
            entity_type: "redirect",
            entity_id: row.id,
            after: { id: row.id, from_path: row.from_path, to_path: row.to_path, type: row.type },
            source,
          });
        }
      }
      await recordAudits(container, actor, audits);
      return new StepResponse(reportOf(plan), undo);
    } catch (err) {
      // A step that throws gets no compensation: undo what was written here first.
      await undoImport(container, undo);
      throw err;
    }
  },
  async (undo, { container }) => {
    await undoImport(container, undo);
  },
);

async function undoImport(container: MedusaContainer, undo: Undo | undefined) {
  if (!undo) return;
  if (undo.createdIds.length) await svc(container).deleteRedirects(undo.createdIds);
  for (const r of undo.reverted) {
    await svc(container).updateRedirects({ id: r.id, to_path: r.to_path });
  }
}

const revalidateStep = createStep(
  "revalidate-redirects-after-import",
  async (_input: Record<string, never>, { container }) => {
    await notifyRedirectsChanged(container);
    return new StepResponse(undefined);
  },
);

export const importRedirectsWorkflow = createWorkflow("import-redirects", (input: Input) => {
  const report = importStep(input);
  revalidateStep({});
  return new WorkflowResponse(report);
});

export function assertImportSize(rows: readonly unknown[], max: number): void {
  if (!rows.length) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "The file has no rows.");
  }
  if (rows.length > max) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `Too many rows (${rows.length}). Import at most ${max} at a time.`,
    );
  }
}
