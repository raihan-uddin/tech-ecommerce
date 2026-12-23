import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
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
import { unconfirmedCustomers } from "../../lib/email-confirmation";
import { currentPrices } from "../../lib/price-history";
import { DEMAND_MODULE } from "../../modules/demand";
import type DemandModuleService from "../../modules/demand/service";
import { INTEGRATIONS_MODULE } from "../../modules/integrations";
import type IntegrationsModuleService from "../../modules/integrations/service";
import { isUniqueViolation, publishedVariant } from "./store-demand";

// Price alerts (issue 905), built like the stock alerts next door (store-demand.ts,
// back-in-stock.ts): a sign-up from the product page, then one email when the variant's shown
// price is at or below the price the shopper asked about. No audit entry: not a staff change.

export const PRICE_DROPPED = "demand.price_alert.price_dropped";

export type CreatePriceAlertInput = {
  variant_id: string;
  email: string;
  target_amount: number;
  locale: "en" | "bn";
  customer_id?: string | null;
};

type Undo = { created: string } | { id: string; target_amount: number; locale: "en" | "bn" } | null;

const createPriceAlertStep = createStep(
  "create-price-alert",
  async (input: CreatePriceAlertInput, { container }) => {
    const product_id = await publishedVariant(container, input.variant_id);
    const price = (await currentPrices(container, [product_id])).get(input.variant_id);
    if (price === undefined) {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "This product has no price to watch");
    }
    if (input.target_amount >= price) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `The alert price must be below the current price (${price})`,
      );
    }
    const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
    // As for stock alerts (issue 1095): a customer has one waiting alert per product and
    // account; a guest row is never matched to an account. A guest has one per product, email
    // and price: anyone can type an email, so a guest sign-up never changes a waiting alert
    // (security review L5); the same price again is the same alert.
    const findActive = async () =>
      (
        await demand.listPriceAlerts(
          input.customer_id
            ? { variant_id: input.variant_id, customer_id: input.customer_id, status: "active" }
            : {
                variant_id: input.variant_id,
                email: input.email,
                target_amount: input.target_amount,
                customer_id: null,
                status: "active",
              },
          { take: 1 },
        )
      )[0];
    // Asking again is not an error: the customer's waiting alert takes the new target.
    const retarget = async (row: NonNullable<Awaited<ReturnType<typeof findActive>>>) => {
      if (!input.customer_id) return new StepResponse({ id: row.id }, null as Undo);
      await demand.updatePriceAlerts({
        id: row.id,
        target_amount: input.target_amount,
        locale: input.locale,
      });
      return new StepResponse({ id: row.id }, {
        id: row.id,
        target_amount: row.target_amount,
        locale: row.locale,
      } as Undo);
    };
    const existing = await findActive();
    if (existing) return retarget(existing);
    try {
      const alert = await demand.createPriceAlerts({ ...input, product_id });
      return new StepResponse({ id: alert.id }, { created: alert.id } as Undo);
    } catch (e) {
      const raced = isUniqueViolation(e) ? await findActive() : undefined;
      if (!raced) throw e;
      return retarget(raced);
    }
  },
  async (undo, { container }) => {
    if (!undo) return;
    const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
    if ("created" in undo) await demand.deletePriceAlerts(undo.created);
    else await demand.updatePriceAlerts(undo);
  },
);

export const createPriceAlertWorkflow = createWorkflow(
  "create-price-alert",
  (input: CreatePriceAlertInput) => new WorkflowResponse(createPriceAlertStep(input)),
);

// When a price changed: active alerts of those variants whose target the price has reached
// become `sending`, and one PRICE_DROPPED {id} event per address and variant is emitted (the
// oldest sign-up). The `demand-price-drop-email` subscriber queues the email; the email provider
// settles the alert. While the email connector is not configured the alerts stay `active`; the
// `retry-failed-emails` job runs this again.
const markStep = createStep(
  "mark-price-alerts-dropped",
  async ({ variant_ids }: { variant_ids: string[] }, { container }) => {
    const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
    const none = { ids: [] as string[], send: [] as string[] };
    // "Notify me" switched off (Business & legal → Stock, #1430): no new emails; the alerts stay
    // `active`, so the retry job's sweep sends them once it is on again.
    if (!(await demandSettings(container)).notify_me) return new StepResponse(none, [] as string[]);
    const alerts = await demand.listPriceAlerts(
      { variant_id: variant_ids, status: "active" },
      {
        select: ["id", "variant_id", "product_id", "email", "target_amount", "customer_id"],
        order: { created_at: "ASC" },
      },
    );
    if (!alerts.length) return new StepResponse(none, [] as string[]);
    const prices = await currentPrices(container, [...new Set(alerts.map((a) => a.product_id))]);
    // An account whose email is not confirmed gets no alert email yet (issue 1588): its alerts
    // stay `active` and go out with a later run, once the customer has confirmed.
    const held = await unconfirmedCustomers(
      container,
      alerts.map((a) => a.customer_id),
    );
    const reached = alerts.filter(
      (a) =>
        (prices.get(a.variant_id) ?? Infinity) <= a.target_amount &&
        !(a.customer_id && held.includes(a.customer_id)),
    );
    const ids = reached.map((a) => a.id);
    if (!ids.length) return new StepResponse(none, [] as string[]);
    const seen = new Set<string>();
    const send = reached
      .filter((a) => {
        const key = `${a.variant_id}\u0000${a.email}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map((a) => a.id);
    const email = await container
      .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
      .getConfig("email");
    if (!email) {
      container
        .resolve(ContainerRegistrationKeys.LOGGER)
        .warn(
          `[demand] ${ids.length} price alert(s) wait: the email connector is not configured in admin`,
        );
      return new StepResponse(none, [] as string[]);
    }
    await demand.updatePriceAlerts({ selector: { id: ids }, data: { status: "sending" } });
    return new StepResponse({ ids, send }, ids);
  },
  async (ids, { container }) => {
    if (!ids?.length) return;
    await container
      .resolve<DemandModuleService>(DEMAND_MODULE)
      .updatePriceAlerts({ selector: { id: ids }, data: { status: "active" } });
  },
);

export const priceDropWorkflow = createWorkflow(
  "demand-price-drop",
  (input: { variant_ids: string[] }) => {
    const marked = markStep(input);
    when({ marked }, ({ marked }) => marked.send.length > 0).then(() => {
      emitEventStep({
        eventName: PRICE_DROPPED,
        data: transform({ marked }, ({ marked }) => marked.send.map((id) => ({ id }))),
      });
    });
    return new WorkflowResponse(marked);
  },
);
