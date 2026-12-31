import {
  convertDraftOrderWorkflow,
  createOrderPaymentCollectionWorkflow,
} from "@medusajs/medusa/core-flows";
import {
  ContainerRegistrationKeys,
  Modules,
  PaymentCollectionStatus,
} from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { openByHand } from "../../lib/cash-payment";
import { countDraftUses, takeBackDraftUses } from "../../lib/draft-coupon-uses";
import { CHOICES, PAYMENT_CHOICE, type PaymentChoice } from "../../lib/draft-payment";
import { restoreOrderMetadataKey } from "../../lib/order-metadata";

type Input = { id: string; choice: PaymentChoice };

/** First, so that nothing else has happened when a promotion has no use left (issue 2049). */
const countCouponUsesStep = createStep(
  "count-draft-coupon-uses",
  async ({ id }: Input, { container }) => {
    await countDraftUses(container, id);
    return new StepResponse(undefined, id);
  },
  async (id, { container }) => {
    if (id) await takeBackDraftUses(container, id);
  },
);

/** From here on the payment says how the order is paid: a second place could differ from it. */
const removeChoiceNoteStep = createStep(
  "remove-payment-choice-note",
  async ({ id, choice }: Input, { container }) => {
    await restoreOrderMetadataKey(container, id, PAYMENT_CHOICE, undefined);
    return new StepResponse(undefined, { id, choice });
  },
  async (undo, { container }) => {
    if (undo) await restoreOrderMetadataKey(container, undo.id, PAYMENT_CHOICE, undo.choice);
  },
);

/**
 * One open payment of exactly what the order owes, as a shop order has it; none for 0. Captures
 * nothing. The last step: when it fails, it closes what it made and Medusa undoes the conversion.
 */
const openPaymentStep = createStep(
  "open-draft-order-payment",
  async ({ id, choice }: Input, { container }) => {
    // Without `total`: see FIELDS in lib/cash-payment.ts.
    const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "order",
      fields: [
        "currency_code",
        "summary.*",
        "payment_collections.id",
        "payment_collections.status",
        "payment_collections.payments.id",
      ],
      filters: { id },
    });
    const order = data[0] as unknown as {
      currency_code: string;
      summary?: { pending_difference?: unknown } | null;
      payment_collections?: { id: string; status: string; payments?: unknown[] }[];
    };
    const amount = Number(order.summary?.pending_difference ?? 0);
    if (!(amount > 0)) return new StepResponse({ amount: 0 });

    let collectionId = order.payment_collections?.find(
      (c) => c.status === PaymentCollectionStatus.NOT_PAID && !c.payments?.length,
    )?.id;
    if (!collectionId) {
      const { result } = await createOrderPaymentCollectionWorkflow(container).run({
        input: { order_id: id, amount },
      });
      collectionId = result[0]!.id;
    }
    const payments = container.resolve(Modules.PAYMENT);
    try {
      await payments.updatePaymentCollections(collectionId, { amount });
      await openByHand(payments, collectionId, {
        provider_id: CHOICES[choice],
        amount,
        currency_code: order.currency_code,
        metadata: {},
      });
    } catch (err) {
      // Never used again: the next try makes its own.
      const { payments: made = [] } = await payments.retrievePaymentCollection(collectionId, {
        relations: ["payments"],
      });
      for (const p of made) await payments.cancelPayment(p.id);
      await payments.updatePaymentCollections(collectionId, {
        status: PaymentCollectionStatus.CANCELED,
      });
      throw err;
    }
    return new StepResponse({ amount });
  },
);

/**
 * Medusa's conversion, and the order's payment (issue 1934). `order.placed` waits for this whole
 * workflow, so the emails know how the order is paid. The caller holds the order's lock.
 */
export const convertDraftOrderWithPaymentWorkflow = createWorkflow(
  "convert-draft-order-with-payment",
  (input: Input) => {
    countCouponUsesStep(input);
    convertDraftOrderWorkflow.runAsStep({ input: { id: input.id } });
    removeChoiceNoteStep(input);
    return new WorkflowResponse(openPaymentStep(input));
  },
);
