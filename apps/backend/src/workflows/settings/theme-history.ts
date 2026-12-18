import type { MedusaContainer } from "@medusajs/framework/types";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { replaceSettingValue } from "../../lib/shop-setting-value";
import {
  addVersion,
  readVersions,
  THEME_DRAFT_KEY,
  THEME_VERSIONS_KEY,
  type ThemeDraft,
  type ThemeValue,
} from "../../lib/theme-history";
import { SHOP_SETTINGS_MODULE } from "../../modules/shop-settings";
import type ShopSettingsModuleService from "../../modules/shop-settings/service";
import { saveSettingStep } from "./update-shop-setting";

// Theme drafts, versions and rollback (issue 354). Each write is one workflow: the rows change
// and the audit entry is written together, and any failure undoes the rest (fail-closed).

type Row = { value: Record<string, unknown>; updated_by: string | null } | null;

async function readRow(container: MedusaContainer, key: string) {
  const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
  const [row] = await settings.listShopSettings({ key });
  return { settings, row };
}

/** Puts `value` as the whole row of `key` (null removes the row). Returns the previous row. */
async function putRow(
  container: MedusaContainer,
  key: string,
  value: Record<string, unknown> | null,
  updatedBy: string | null,
): Promise<Row> {
  const { settings, row } = await readRow(container, key);
  const previous: Row = row
    ? { value: row.value as Record<string, unknown>, updated_by: row.updated_by ?? null }
    : null;
  if (value === null) {
    if (row) await settings.deleteShopSettings(row.id);
  } else if (row) {
    // Whole-value replace: the module's update deep-merges objects.
    await replaceSettingValue(container, row.id, value, updatedBy);
  } else {
    await settings.createShopSettings({ key, value, updated_by: updatedBy });
  }
  return previous;
}

const putRowStep = createStep(
  "put-theme-history-row",
  async (
    input: { key: string; value: Record<string, unknown> | null; actor: AuditActor },
    { container },
  ) => {
    const previous = await putRow(container, input.key, input.value, input.actor.user_id);
    return new StepResponse(previous, { key: input.key, previous });
  },
  async (undo, { container }) => {
    if (!undo) return;
    await putRow(
      container,
      undo.key,
      undo.previous?.value ?? null,
      undo.previous?.updated_by ?? null,
    );
  },
);

type VersionInput = {
  value: ThemeValue;
  note: string;
  actor: AuditActor;
  actorEmail: string | null;
  rollbackOf: number | null;
};

const addThemeVersionStep = createStep(
  "add-theme-version",
  async (input: VersionInput, { container }) => {
    const { row } = await readRow(container, THEME_VERSIONS_KEY);
    const { list, version } = addVersion(readVersions(row?.value), {
      value: input.value,
      note: input.note,
      by: input.actor.user_id,
      by_email: input.actorEmail,
      at: new Date().toISOString(),
      rollback_of: input.rollbackOf,
    });
    const previous = await putRow(container, THEME_VERSIONS_KEY, list, input.actor.user_id);
    return new StepResponse({ version }, previous);
  },
  async (previous, { container }) => {
    await putRow(
      container,
      THEME_VERSIONS_KEY,
      previous?.value ?? null,
      previous?.updated_by ?? null,
    );
  },
);

/** The draft row is removed after a publish from the screen; a direct save leaves it alone. */
const clearDraftStep = createStep(
  "clear-theme-draft",
  async (input: { clear: boolean; actor: AuditActor }, { container }) => {
    if (!input.clear) return new StepResponse(null, null);
    const previous = await putRow(container, THEME_DRAFT_KEY, null, input.actor.user_id);
    return new StepResponse(null, previous);
  },
  async (previous, { container }) => {
    if (previous) await putRow(container, THEME_DRAFT_KEY, previous.value, previous.updated_by);
  },
);

export type PublishThemeInput = {
  value: ThemeValue;
  note: string;
  actor: AuditActor;
  actorEmail: string | null;
  /** `settings.theme.publish`, `settings.theme.rollback` or `settings.theme.update` (direct save). */
  action: string;
  rollbackOf: number | null;
  clearDraft: boolean;
};

/**
 * Publishes a theme: replaces the live `theme` value, adds a version (last 20 kept), clears the
 * draft when asked, and audits the change with the version number and note.
 */
export const publishThemeWorkflow = createWorkflow("publish-theme", (input: PublishThemeInput) => {
  const saved = saveSettingStep(
    transform({ input }, ({ input }) => ({
      key: "theme",
      value: input.value,
      actor: input.actor,
    })),
  );
  const added = addThemeVersionStep(
    transform({ input }, ({ input }) => ({
      value: input.value,
      note: input.note,
      actor: input.actor,
      actorEmail: input.actorEmail,
      rollbackOf: input.rollbackOf,
    })),
  );
  clearDraftStep(
    transform({ input }, ({ input }) => ({ clear: input.clearDraft, actor: input.actor })),
  );
  recordAuditStep(
    transform({ input, saved, added }, ({ input, saved, added }) => ({
      actor: input.actor,
      action: input.action,
      entity_type: "shop_setting",
      entity_id: "theme",
      before: saved.previous,
      after: { ...input.value, version: added.version, note: input.note },
    })),
  );
  return new WorkflowResponse(
    transform({ saved, added }, ({ saved, added }) => ({
      value: saved.value,
      previous: saved.previous,
      version: added.version,
    })),
  );
});

type DraftInput = { draft: ThemeDraft | null; actor: AuditActor };

/** Saves (`draft`) or discards (null) the theme draft; the live shop does not change. */
export const saveThemeDraftWorkflow = createWorkflow("save-theme-draft", (input: DraftInput) => {
  const previous = putRowStep(
    transform({ input }, ({ input }) => ({
      key: THEME_DRAFT_KEY,
      value: input.draft as Record<string, unknown> | null,
      actor: input.actor,
    })),
  );
  recordAuditStep(
    transform({ input, previous }, ({ input, previous }) => ({
      actor: input.actor,
      action: input.draft ? "settings.theme_draft.save" : "settings.theme_draft.discard",
      entity_type: "shop_setting",
      entity_id: "theme",
      before: (previous?.value as ThemeDraft | undefined)?.value ?? null,
      after: input.draft?.value ?? null,
    })),
  );
  return new WorkflowResponse(input.draft);
});
