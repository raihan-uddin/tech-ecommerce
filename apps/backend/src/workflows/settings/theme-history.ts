import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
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
  /** The live theme before this publish (null = never saved). */
  previousLive: ThemeValue | null;
};

/** Note of the version that keeps the look published before versions existed (issue 354). */
export const LIVE_BEFORE_VERSIONS_NOTE = "Live before versions";

/**
 * Adds the new version. On the first publish with versions, the look that was live until then is
 * added first (note "Live before versions"), so the first publish can be rolled back too. The
 * undo removes only the entries this step added; anything another publish added stays.
 */
const addThemeVersionStep = createStep(
  "add-theme-version",
  async (input: VersionInput, { container }) => {
    const { row } = await readRow(container, THEME_VERSIONS_KEY);
    let list = readVersions(row?.value);
    const at = new Date().toISOString();
    const added: number[] = [];
    if (!list.items.length && input.previousLive) {
      const first = addVersion(list, {
        value: input.previousLive,
        note: LIVE_BEFORE_VERSIONS_NOTE,
        by: null,
        by_email: null,
        at,
        rollback_of: null,
      });
      list = first.list;
      added.push(first.version);
    }
    const next = addVersion(list, {
      value: input.value,
      note: input.note,
      by: input.actor.user_id,
      by_email: input.actorEmail,
      at,
      rollback_of: input.rollbackOf,
    });
    added.push(next.version);
    await putRow(container, THEME_VERSIONS_KEY, next.list, input.actor.user_id);
    return new StepResponse({ version: next.version }, added);
  },
  async (added, { container }) => {
    if (!added?.length) return;
    const { row } = await readRow(container, THEME_VERSIONS_KEY);
    if (!row) return;
    const list = readVersions(row.value);
    const items = list.items.filter((v) => !added.includes(v.version));
    await putRow(container, THEME_VERSIONS_KEY, { ...list, items }, row.updated_by ?? null);
  },
);

/**
 * Clears the draft after a publish, but only the draft that was published: when `ifUpdatedAt`
 * no longer matches (someone saved a newer draft meanwhile) or is null, the draft is kept.
 */
const clearDraftStep = createStep(
  "clear-theme-draft",
  async (input: { ifUpdatedAt: string | null; actor: AuditActor }, { container }) => {
    if (!input.ifUpdatedAt) return new StepResponse({ cleared: false }, null);
    const { row } = await readRow(container, THEME_DRAFT_KEY);
    const draft = row?.value as ThemeDraft | undefined;
    if (!draft || draft.updated_at !== input.ifUpdatedAt) {
      return new StepResponse({ cleared: false }, null);
    }
    const previous = await putRow(container, THEME_DRAFT_KEY, null, input.actor.user_id);
    return new StepResponse({ cleared: true }, previous);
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
  /** `updated_at` of the draft being published; it is cleared only if still that one. */
  clearDraftIfUpdatedAt: string | null;
};

/**
 * Publishes a theme: replaces the live `theme` value, adds a version (last 20 kept), clears the
 * published draft, and audits the change with the version number and note. Run it through
 * `runThemePublish` so two publishes never interleave.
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
    transform({ input, saved }, ({ input, saved }) => ({
      value: input.value,
      note: input.note,
      actor: input.actor,
      actorEmail: input.actorEmail,
      rollbackOf: input.rollbackOf,
      previousLive: saved.previous,
    })),
  );
  const draft = clearDraftStep(
    transform({ input }, ({ input }) => ({
      ifUpdatedAt: input.clearDraftIfUpdatedAt,
      actor: input.actor,
    })),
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
    transform({ saved, added, draft }, ({ saved, added, draft }) => ({
      value: saved.value,
      previous: saved.previous,
      version: added.version,
      draftCleared: draft.cleared,
    })),
  );
});

/** Any number that is the same for every process: the advisory lock id of theme publishes. */
const THEME_PUBLISH_LOCK = 354_855;

type Knex = {
  transaction<T>(
    fn: (trx: { raw(sql: string, b?: unknown[]): Promise<unknown> }) => Promise<T>,
  ): Promise<T>;
};

/**
 * Runs the publish workflow while holding a Postgres advisory lock (transaction-scoped, on its
 * own connection), so publishes, rollbacks and direct saves from any server process run one at a
 * time and every one sees the version list the previous one wrote.
 */
export async function runThemePublish(container: MedusaContainer, input: PublishThemeInput) {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Knex;
  return pg.transaction(async (trx) => {
    await trx.raw("select pg_advisory_xact_lock(?)", [THEME_PUBLISH_LOCK]);
    const { result } = await publishThemeWorkflow(container).run({ input });
    return result;
  });
}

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
