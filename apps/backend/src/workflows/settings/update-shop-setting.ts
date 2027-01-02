import type { MedusaContainer } from "@medusajs/framework/types";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { changedParts } from "../../lib/settings-notice";
import { replaceSettingValue } from "../../lib/shop-setting-value";
import { CURRENCY } from "../../lib/seed-store";
import { SHOP_SETTINGS_MODULE } from "../../modules/shop-settings";
import type ShopSettingsModuleService from "../../modules/shop-settings/service";

// One setting change (#367, #627): save, keep Medusa's VAT rate and tax-inclusive price
// preference in sync for `tax`, then the audit entry (fail-closed: any failure undoes it all).

type Value = Record<string, unknown>;
type Input = {
  key: string;
  value: Value;
  actor: AuditActor;
  /** The value the form was opened with (null = none was saved); left out = not checked. */
  base?: Value | null;
};

/** 409: somebody saved this setting after the form was opened. */
export const SETTING_CHANGED_MESSAGE =
  "Someone else changed these settings after you opened them. Press Cancel to load the new ones, then make your change again.";

export const saveSettingStep = createStep(
  "save-shop-setting",
  async ({ key, value, actor, base }: Input, { container }) => {
    const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
    const [row] = await settings.listShopSettings({ key });
    const changed = () => new MedusaError(MedusaError.Types.CONFLICT, SETTING_CHANGED_MESSAGE);
    if (row) {
      // Replace, not update: the module's update deep-merges, so a removed key would stay.
      if (!(await replaceSettingValue(container, row.id, value, actor.user_id, base))) {
        throw changed();
      }
    } else {
      if (base) throw changed();
      await settings.createShopSettings({ key, value, updated_by: actor.user_id });
    }
    const previous = row ? { value: row.value as Value, updated_by: row.updated_by } : null;
    return new StepResponse({ key, value, previous: previous?.value ?? null }, { key, previous });
  },
  async (undo, { container }) => {
    if (!undo) return;
    const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
    const [row] = await settings.listShopSettings({ key: undo.key });
    if (!row) return;
    if (undo.previous) {
      await replaceSettingValue(
        container,
        row.id,
        undo.previous.value,
        (undo.previous.updated_by as string | null | undefined) ?? null,
      );
    } else await settings.deleteShopSettings(row.id);
  },
);

/** VAT rate plus `is_tax_inclusive` per price-preference id. */
type TaxState = { rateId: string; rate: number; inclusive: Record<string, boolean> };

/**
 * Medusa's VAT rate (code "vat", seeded) and the BDT tax-inclusive price preferences: the
 * currency one (`currency_code=bdt`) and each BDT region's (`region_id`). A region preference
 * takes precedence over the currency one, so both must follow the setting.
 */
async function medusaTax(container: MedusaContainer): Promise<TaxState> {
  const pricing = container.resolve(Modules.PRICING);
  const [rate] = await container.resolve(Modules.TAX).listTaxRates({ code: "vat" });
  const regionIds = (
    await container.resolve(Modules.REGION).listRegions({ currency_code: CURRENCY })
  ).map((r) => r.id);
  const currencyPrefs = await pricing.listPricePreferences({
    attribute: "currency_code",
    value: [CURRENCY],
  });
  const regionPrefs = regionIds.length
    ? await pricing.listPricePreferences({ attribute: "region_id", value: regionIds })
    : [];
  if (!rate || !currencyPrefs.length || !regionPrefs.length) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      "VAT rate or BDT price preferences missing: run the store seed first",
    );
  }
  const inclusive = Object.fromEntries(
    [...currencyPrefs, ...regionPrefs].map((p) => [p.id, Boolean(p.is_tax_inclusive)]),
  );
  return { rateId: rate.id, rate: Number(rate.rate), inclusive };
}

async function setMedusaTax(container: MedusaContainer, state: TaxState) {
  await container.resolve(Modules.TAX).updateTaxRates(state.rateId, { rate: state.rate });
  const pricing = container.resolve(Modules.PRICING);
  for (const [id, isInclusive] of Object.entries(state.inclusive)) {
    await pricing.updatePricePreferences({ id }, { is_tax_inclusive: isInclusive });
  }
}

const syncTaxStep = createStep(
  "sync-medusa-tax",
  async ({ key, value }: Input, { container }) => {
    if (key !== "tax") return new StepResponse(null, null);
    const previous = await medusaTax(container);
    const isInclusive = Boolean(value.prices_include_tax);
    await setMedusaTax(container, {
      rateId: previous.rateId,
      rate: Number(value.vat_rate_pct),
      inclusive: Object.fromEntries(Object.keys(previous.inclusive).map((id) => [id, isInclusive])),
    });
    return new StepResponse(null, previous);
  },
  async (previous, { container }) => {
    if (previous) await setMedusaTax(container, previous);
  },
);

export const updateShopSettingWorkflow = createWorkflow("update-shop-setting", (input: Input) => {
  const result = saveSettingStep(input);
  syncTaxStep(input);
  recordAuditStep(
    transform({ input, result }, ({ input, result }) => {
      // For the email to the Owners (jobs/settings-notice.ts).
      const changed = changedParts(input.key, result.previous, result.value);
      return {
        actor: input.actor,
        action: `settings.${input.key}.update`,
        entity_type: "shop_setting",
        entity_id: input.key,
        before: result.previous,
        after: { ...result.value, ...(changed.length && { _changed: changed }) },
      };
    }),
  );
  return new WorkflowResponse(result);
});
