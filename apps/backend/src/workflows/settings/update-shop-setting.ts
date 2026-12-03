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
import { CURRENCY } from "../../lib/seed-store";
import { SHOP_SETTINGS_MODULE } from "../../modules/shop-settings";
import type ShopSettingsModuleService from "../../modules/shop-settings/service";

// One setting change (#367, #627): save, keep Medusa's VAT rate and tax-inclusive price
// preference in sync for `tax`, then the audit entry (fail-closed: any failure undoes it all).

type Value = Record<string, unknown>;
type Input = { key: string; value: Value; actor: AuditActor };

const saveSettingStep = createStep(
  "save-shop-setting",
  async ({ key, value, actor }: Input, { container }) => {
    const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
    const [row] = await settings.listShopSettings({ key });
    if (row) {
      await settings.updateShopSettings({ id: row.id, value, updated_by: actor.user_id });
    } else {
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
    if (undo.previous) await settings.updateShopSettings({ id: row.id, ...undo.previous });
    else await settings.deleteShopSettings(row.id);
  },
);

type TaxState = { rate: number; inclusive: boolean };

/** Medusa's VAT rate (code "vat", seeded) and the BDT tax-inclusive price preference. */
async function medusaTax(container: MedusaContainer) {
  const [rate] = await container.resolve(Modules.TAX).listTaxRates({ code: "vat" });
  const [pref] = await container
    .resolve(Modules.PRICING)
    .listPricePreferences({ attribute: "currency_code", value: CURRENCY });
  if (!rate || !pref) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      "VAT rate or BDT price preference missing: run the store seed first",
    );
  }
  return { rate, pref };
}

async function setMedusaTax(container: MedusaContainer, state: TaxState) {
  const { rate, pref } = await medusaTax(container);
  await container.resolve(Modules.TAX).updateTaxRates(rate.id, { rate: state.rate });
  await container
    .resolve(Modules.PRICING)
    .updatePricePreferences({ id: pref.id }, { is_tax_inclusive: state.inclusive });
}

const syncTaxStep = createStep(
  "sync-medusa-tax",
  async ({ key, value }: Input, { container }) => {
    if (key !== "tax") return new StepResponse(null, null);
    const { rate, pref } = await medusaTax(container);
    const previous: TaxState = { rate: Number(rate.rate), inclusive: pref.is_tax_inclusive };
    await setMedusaTax(container, {
      rate: Number(value.vat_rate_pct),
      inclusive: Boolean(value.prices_include_tax),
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
    transform({ input, result }, ({ input, result }) => ({
      actor: input.actor,
      action: `settings.${input.key}.update`,
      entity_type: "shop_setting",
      entity_id: input.key,
      before: result.previous,
      after: result.value,
    })),
  );
  return new WorkflowResponse(result);
});
