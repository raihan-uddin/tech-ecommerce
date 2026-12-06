import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { CURRENCY, DELIVERY_DHAKA, DELIVERY_OUTSIDE } from "../../lib/seed-store";
import { SHOP_SETTINGS_MODULE } from "../../modules/shop-settings";
import type ShopSettingsModuleService from "../../modules/shop-settings/service";

// One setting change (#367, #627): save, keep Medusa's VAT rate and tax-inclusive price
// preference in sync for `tax` and the free-delivery prices for `delivery`, then the audit entry
// (fail-closed: any failure undoes it all).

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

type RuleRow = { attribute: string; operator: string; value: string };
type PriceRow = {
  id: string;
  price_set_id: string;
  currency_code: string;
  price_rules?: RuleRow[] | null;
};

/**
 * Free home delivery (issue 964). Each home-delivery shipping option gets, beside every fee, a
 * price of 0 that applies when the cart's `item_total` is at least `freeOver`. Medusa then prices
 * the option itself: in the checkout list, on the cart's shipping method (re-priced whenever the
 * cart changes) and on the order. null removes those prices, so the fees apply again. Store
 * pickup is not touched.
 */
async function setFreeDelivery(container: MedusaContainer, freeOver: number | null) {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "shipping_option",
    fields: [
      "type.code",
      "prices.id",
      "prices.price_set_id",
      "prices.currency_code",
      "prices.price_rules.attribute",
      "prices.price_rules.operator",
      "prices.price_rules.value",
    ],
    filters: {},
  });
  const prices = (data as { type?: { code?: string } | null; prices?: PriceRow[] }[])
    .filter((o) => [DELIVERY_DHAKA, DELIVERY_OUTSIDE].includes(o.type?.code ?? ""))
    .flatMap((o) => o.prices ?? []);
  const isWaiver = (p: PriceRow) => (p.price_rules ?? []).some((r) => r.attribute === "item_total");
  const pricing = container.resolve(Modules.PRICING);
  const stale = prices.filter(isWaiver).map((p) => p.id);
  if (stale.length) await pricing.removePrices(stale);
  if (freeOver === null) return;
  const fees = prices.filter((p) => !isWaiver(p));
  if (!fees.length) return;
  await pricing.addPrices(
    fees.map((fee) => ({
      priceSetId: fee.price_set_id,
      prices: [
        {
          amount: 0,
          currency_code: fee.currency_code,
          rules: {
            // The fee's own rules (its region), so the waiver applies wherever the fee does.
            ...Object.fromEntries((fee.price_rules ?? []).map((r) => [r.attribute, r.value])),
            item_total: [{ operator: "gte" as const, value: freeOver }],
          },
        },
      ],
    })),
  );
}

const syncFreeDeliveryStep = createStep(
  "sync-free-delivery",
  async (
    { key, value, previous }: { key: string; value: Value; previous: Value | null },
    { container },
  ) => {
    if (key !== "delivery") return new StepResponse(null, null);
    await setFreeDelivery(container, value.free_over as number | null);
    return new StepResponse(null, { free_over: (previous?.free_over as number | null) ?? null });
  },
  async (undo, { container }) => {
    if (undo) await setFreeDelivery(container, undo.free_over);
  },
);

export const updateShopSettingWorkflow = createWorkflow("update-shop-setting", (input: Input) => {
  const result = saveSettingStep(input);
  syncTaxStep(input);
  syncFreeDeliveryStep(
    transform({ input, result }, ({ input, result }) => ({
      key: input.key,
      value: input.value,
      previous: result.previous,
    })),
  );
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
