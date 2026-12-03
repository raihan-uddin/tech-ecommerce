import type { MedusaContainer } from "@medusajs/framework/types";
import { MedusaError } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { redirectLoops } from "../../lib/redirects";
import { REDIRECT_MODULE } from "../../modules/redirect";
import type RedirectModuleService from "../../modules/redirect/service";

// Redirects admin (issue 261, `content.publish`). Each write ends with a fail-closed audit entry.

export const REDIRECT_FIELDS = ["id", "from_path", "to_path", "created_at"] as const;
/** Most rules one installation keeps (the storefront loads them all). */
export const MAX_REDIRECTS = 5000;

type Row = { id: string; from_path: string; to_path: string };
const pick = (r: Row): Row => ({ id: r.id, from_path: r.from_path, to_path: r.to_path });

const redirects = (c: MedusaContainer) => c.resolve<RedirectModuleService>(REDIRECT_MODULE);

type CreateInput = { data: { from_path: string; to_path: string }; actor: AuditActor };

const createRedirectStep = createStep(
  "create-redirect",
  async ({ data }: CreateInput, { container }) => {
    const all = await redirects(container).listRedirects(
      {},
      { select: ["from_path", "to_path"], take: MAX_REDIRECTS + 1 },
    );
    const invalid = (message: string) => new MedusaError(MedusaError.Types.INVALID_DATA, message);
    if (all.length >= MAX_REDIRECTS) throw invalid("The redirect list is full.");
    if (all.some((r) => r.from_path === data.from_path)) {
      throw invalid("This old path already has a redirect. Delete it first.");
    }
    if (redirectLoops(all, data.from_path, data.to_path)) {
      throw invalid("This redirect would make a loop with the ones already saved.");
    }
    const row = await redirects(container).createRedirects(data);
    return new StepResponse(pick(row), row.id);
  },
  async (id, { container }) => {
    if (id) await redirects(container).deleteRedirects(id);
  },
);

export const createRedirectWorkflow = createWorkflow("create-redirect", (input: CreateInput) => {
  const redirect = createRedirectStep(input);
  recordAuditStep(
    transform({ input, redirect }, ({ input, redirect }) => ({
      actor: input.actor,
      action: "redirect.create",
      entity_type: "redirect",
      entity_id: redirect.id,
      after: redirect,
    })),
  );
  return new WorkflowResponse(redirect);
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
  return new WorkflowResponse(before);
});
