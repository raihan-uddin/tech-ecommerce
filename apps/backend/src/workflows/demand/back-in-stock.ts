import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  when,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { emitEventStep } from "@medusajs/medusa/core-flows";
import { demandSettings } from "../../lib/demand-settings";
import {
  sellableLocations,
  VARIANT_QTY_FIELDS,
  variantQty,
  type VariantLevels,
} from "../../lib/stock-state";
import { alertsToSend, giveBack, withinDailyLimit } from "../../lib/alert-emails";
import { revalidateWaitingCount } from "../../lib/waiting-count";
import { DEMAND_MODULE } from "../../modules/demand";
import { INTEGRATIONS_MODULE } from "../../modules/integrations";
import type IntegrationsModuleService from "../../modules/integrations/service";
import type DemandModuleService from "../../modules/demand/service";
import { DEMAND_EVENTS } from "./store-demand";

// When stock arrives (#324, #185): active alerts of variants that now have stock are claimed
// (`sending`) in one statement, and one `demand.stock_alert.back_in_stock {ids}` event lists one
// alert per address and variant (the oldest sign-up; issue 1095), oldest first (issue 857). The
// `demand-back-in-stock-email` subscriber queues the emails in that order; the email provider
// marks the alert `notified`, or `failed` after the last retry (#496). While the email connector
// is not configured the alerts stay `active`; the `retry-failed-emails` job runs this again.
// Alerts exist only while people wait for stock, so "has active alerts and now has stock" is the
// 0 → >0 change; once marked, an alert is not active, so a second stock update sends nothing.

/**
 * Units of each variant that can be sold now (lib/stock-state, the shop's own count; Infinity
 * when stock is not tracked). Empty while no location is linked to the shop's sales channel
 * (issue 1761): nothing can be bought, so no email goes out and the alerts stay `active`.
 */
export async function availableQuantities(container: MedusaContainer, variantIds: string[]) {
  const [locations, { data }] = await Promise.all([
    sellableLocations(container),
    container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "product_variant",
      fields: ["id", ...VARIANT_QTY_FIELDS],
      filters: { id: variantIds },
    }),
  ]);
  if (!locations) return new Map<string, number>();
  return new Map(
    (data as (VariantLevels & { id: string })[]).map((v) => [
      v.id,
      variantQty(v, locations) ?? Infinity,
    ]),
  );
}

const markStep = createStep(
  "mark-stock-alerts-back-in-stock",
  async ({ variant_ids }: { variant_ids: string[] }, { container }) => {
    const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
    const none = { ids: [] as string[], send: [] as string[] };
    // "Notify me" switched off (Business & legal → Stock, #1430): no new emails, and the alerts
    // stay `active`, so switching it back on sends them (the retry job sweeps waiting alerts).
    if (!(await demandSettings(container)).notify_me) return new StepResponse(none, [] as string[]);
    const alerts = await demand.listStockAlerts(
      { variant_id: variant_ids, status: "active" },
      {
        select: ["id", "variant_id", "customer_id", "email"],
        order: { created_at: "ASC", id: "ASC" },
      },
    );
    if (!alerts.length) return new StepResponse(none, [] as string[]);
    const stock = await availableQuantities(container, [
      ...new Set(alerts.map((a) => a.variant_id)),
    ]);
    const stocked = [...stock].filter(([, n]) => n > 0).map(([id]) => id);
    // The ones that may not be emailed (yet) stay `active` for a later run (issues 1588, 1718).
    const waiting = await alertsToSend(
      container,
      "stock",
      alerts.filter((a) => stocked.includes(a.variant_id)),
    );
    if (!waiting.length) return new StepResponse(none, [] as string[]);
    const email = await container
      .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
      .getConfig("email");
    if (!email) {
      container
        .resolve(ContainerRegistrationKeys.LOGGER)
        .warn(
          `[demand] ${waiting.length} stock alert(s) wait: the email connector is not configured in admin`,
        );
      return new StepResponse(none, [] as string[]);
    }
    // One atomic claim (issue 857): with several workers, each alert is claimed by one run only.
    // The ones over their address's limit for the day wait for a later run, which looks at the
    // stock and at the stops again (issue 1718).
    const due = await withinDailyLimit(waiting);
    const claimed = await demand.claimStockAlerts(due.map((a) => a.id));
    await giveBack(due, claimed);
    const ids = claimed.map((a) => a.id);
    // They no longer wait: the product pages' waiting count follows (issue 817).
    await revalidateWaitingCount(container, [...new Set(claimed.map((a) => a.product_id))]);
    // One email per address and product (issue 1095): a guest row and an account row can wait with
    // the same email. All of them are claimed; only the oldest gets the email, and the provider
    // settles the others with it (settleStockAlert).
    const seen = new Set<string>();
    const send = claimed
      .filter((a) => {
        const key = `${a.variant_id}\u0000${a.email}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map((a) => a.id);
    return new StepResponse({ ids, send }, ids);
  },
  async (ids, { container }) => {
    if (!ids?.length) return;
    const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
    const back = await demand.updateStockAlerts({
      selector: { id: ids },
      data: { status: "active" },
    });
    // They wait again: the waiting count follows (issue 817).
    await revalidateWaitingCount(container, [...new Set(back.map((a) => a.product_id))]);
  },
);

export const backInStockWorkflow = createWorkflow(
  "demand-back-in-stock",
  (input: { variant_ids: string[] }) => {
    const marked = markStep(input);
    when({ marked }, ({ marked }) => marked.send.length > 0).then(() => {
      // One event with the ids in sign-up order: one subscriber sends them one after another.
      emitEventStep({
        eventName: DEMAND_EVENTS.backInStock,
        data: transform({ marked }, ({ marked }) => ({ ids: marked.send })),
      });
    });
    return new WorkflowResponse(transform({ marked }, ({ marked }) => marked.ids));
  },
);
