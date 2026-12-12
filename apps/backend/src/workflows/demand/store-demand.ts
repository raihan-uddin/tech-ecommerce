import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, ProductStatus } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  when,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { emitEventStep } from "@medusajs/medusa/core-flows";
import { DEMAND_MODULE } from "../../modules/demand";
import type DemandModuleService from "../../modules/demand/service";

// Customer sign-ups from the storefront (#185, #186, #321). No account needed; customer_id is
// set when a signed-in customer sends the form. No audit entry: these are not staff changes.

export const DEMAND_EVENTS = {
  alertCreated: "demand.stock_alert.created",
  requestCreated: "demand.product_request.created",
  backInStock: "demand.stock_alert.back_in_stock",
} as const;

/** The variant's product id, if the variant exists and its product is published. */
export async function publishedVariant(container: MedusaContainer, variantId: string) {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product_variant",
    fields: ["id", "product_id", "product.status"],
    filters: { id: variantId },
  });
  const v = data[0] as { product_id: string; product?: { status: string } } | undefined;
  if (!v || v.product?.status !== ProductStatus.PUBLISHED) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, "Product not found");
  }
  return v.product_id;
}

async function publishedProduct(container: MedusaContainer, productId: string) {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product",
    fields: ["id", "status"],
    filters: { id: productId },
  });
  if ((data[0] as { status?: string } | undefined)?.status !== ProductStatus.PUBLISHED) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, "Product not found");
  }
}

export type CreateAlertInput = {
  variant_id: string;
  email: string;
  phone?: string | null;
  locale: "en" | "bn";
  customer_id?: string | null;
};

export const isUniqueViolation = (e: unknown) =>
  /unique|duplicate|already exists/i.test(String((e as Error)?.message ?? ""));

const createAlertStep = createStep(
  "create-stock-alert",
  async (input: CreateAlertInput, { container }) => {
    const product_id = await publishedVariant(container, input.variant_id);
    const demand = container.resolve<DemandModuleService>(DEMAND_MODULE);
    // A signed-in customer waits once per product and account; a guest once per product and email
    // (issue 1095). A guest row is never attached to an account by email (account emails are not
    // verified), so a customer gets a row of their own even when a guest waits with that email.
    // A guest who signs up with an email that already waits (guest or account) adds nothing: one
    // email per address and product is sent either way (back-in-stock.ts).
    const findActive = async () =>
      (
        await demand.listStockAlerts(
          input.customer_id
            ? { variant_id: input.variant_id, customer_id: input.customer_id, status: "active" }
            : { variant_id: input.variant_id, email: input.email, status: "active" },
          { take: 1 },
        )
      )[0];
    // Signing up twice for the same product is not an error, and the answer is the same
    // either way (no way to learn whether an email is already signed up).
    const existing = await findActive();
    if (existing)
      return new StepResponse({ id: existing.id, created: false }, null as string | null);
    try {
      const alert = await demand.createStockAlerts({ ...input, product_id });
      return new StepResponse({ id: alert.id, created: true }, alert.id as string | null);
    } catch (e) {
      const raced = isUniqueViolation(e) ? await findActive() : undefined;
      if (!raced) throw e;
      return new StepResponse({ id: raced.id, created: false }, null as string | null);
    }
  },
  async (id, { container }) => {
    if (id) await container.resolve<DemandModuleService>(DEMAND_MODULE).deleteStockAlerts(id);
  },
);

export const createStockAlertWorkflow = createWorkflow(
  "create-stock-alert",
  (input: CreateAlertInput) => {
    const result = createAlertStep(input);
    when({ result }, ({ result }) => result.created).then(() => {
      emitEventStep({
        eventName: DEMAND_EVENTS.alertCreated,
        data: transform({ result }, ({ result }) => ({ id: result.id })),
      });
    });
    return new WorkflowResponse(result);
  },
);

export type CreateRequestInput = {
  variant_id?: string | null;
  product_id?: string | null;
  product_text?: string | null;
  quantity: number;
  name: string;
  phone: string;
  email?: string | null;
  note?: string | null;
  locale: "en" | "bn";
  customer_id?: string | null;
};

const createRequestStep = createStep(
  "create-product-request",
  async (input: CreateRequestInput, { container }) => {
    let product_id = input.product_id ?? null;
    if (input.variant_id) product_id = await publishedVariant(container, input.variant_id);
    else if (product_id) await publishedProduct(container, product_id);
    const request = await container
      .resolve<DemandModuleService>(DEMAND_MODULE)
      .createProductRequests({ ...input, product_id });
    return new StepResponse({ id: request.id }, request.id);
  },
  async (id, { container }) => {
    if (id) await container.resolve<DemandModuleService>(DEMAND_MODULE).deleteProductRequests(id);
  },
);

export const createProductRequestWorkflow = createWorkflow(
  "create-product-request",
  (input: CreateRequestInput) => {
    const result = createRequestStep(input);
    emitEventStep({
      eventName: DEMAND_EVENTS.requestCreated,
      data: transform({ result }, ({ result }) => ({ id: result.id })),
    });
    return new WorkflowResponse(result);
  },
);
