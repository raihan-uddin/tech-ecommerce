import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { paymentShippingError } from "./payment-rule";
import { COD_PROVIDER, SHOWROOM_PROVIDER } from "./seed-store";

// How a phone or showroom order made by staff is paid (issue 1934). The choice is a note on the draft
// (`metadata.payment_method`); converting the draft opens the payment itself and removes the note.

/** The draft's metadata key. Imports and scripts may set it too: checked when it is converted. */
export const PAYMENT_CHOICE = "payment_method";

export const CHOICES = { cod: COD_PROVIDER, showroom: SHOWROOM_PROVIDER } as const;
export type PaymentChoice = keyof typeof CHOICES;

const isChoice = (v: unknown): v is PaymentChoice =>
  typeof v === "string" && Object.hasOwn(CHOICES, v);

export type Refusal = { code: string; message: string };

// Medusa's own buttons show these as they are, so each has both languages.
const NO_CHOICE: Refusal = {
  code: "payment_method_missing",
  message:
    "First choose how the customer pays, in the box “How does the customer pay?” on this page. / " +
    "গ্রাহক কীভাবে টাকা দেবেন, আগে তা বেছে নিন: এই পেজের “গ্রাহক কীভাবে টাকা দেবেন?” বক্সে।",
};
const NO_SHIPPING: Refusal = {
  code: "shipping_option_missing",
  message: "Add a shipping option first. / আগে একটি shipping option যোগ করুন।",
};
const NEEDS_PICKUP: Refusal = {
  code: "payment_method_shipping",
  message:
    "For “Pay at showroom”, the shipping option must be “Store pickup”. Change the shipping option, or choose “Cash on delivery”. / " +
    "“শোরুমে পেমেন্ট” হলে shipping option হতে হবে “Store pickup”। Shipping option বদলান, অথবা “ক্যাশ অন ডেলিভারি” বেছে নিন।",
};
const needsDelivery = (pickup: string): Refusal => ({
  code: "payment_method_shipping",
  message:
    `“Cash on delivery” is only for home delivery. For “${pickup}”, choose “Pay at showroom”, or change the shipping option. / ` +
    `“ক্যাশ অন ডেলিভারি” শুধু হোম ডেলিভারির জন্য। “${pickup}” হলে “শোরুমে পেমেন্ট” বেছে নিন, অথবা shipping option বদলান।`,
});
const STILL_DRAFT: Refusal = {
  code: "draft_order",
  message:
    "Nothing was recorded: this is still a draft. Press “Convert to order” first. / " +
    "কিছু রেকর্ড হয়নি: এটি এখনো খসড়া। আগে “Convert to order” চাপুন।",
};

export const refuse = (res: MedusaResponse, { code, message }: Refusal) =>
  void res.status(409).json({ type: "not_allowed", code, message });

type Draft = {
  is_draft_order: boolean;
  metadata?: Record<string, unknown> | null;
  items?: { requires_shipping: boolean }[];
  shipping_methods?: { name: string; shipping_option_id?: string | null }[];
};

/** The draft with this id; undefined when there is none, or when it is an order by now. */
export async function readDraft(container: MedusaContainer, id: string) {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: [
      "is_draft_order",
      "metadata",
      "items.requires_shipping",
      "shipping_methods.name",
      "shipping_methods.shipping_option_id",
    ],
    filters: { id },
  });
  const order = data[0] as unknown as Draft | undefined;
  return order?.is_draft_order ? order : undefined;
}

/** The draft's saved choice, or why it cannot become an order yet. */
export async function paymentOfDraft(
  container: MedusaContainer,
  draft: Draft,
): Promise<{ choice: PaymentChoice } | { refusal: Refusal }> {
  const choice = draft.metadata?.[PAYMENT_CHOICE];
  if (!isChoice(choice)) return { refusal: NO_CHOICE };
  const methods = draft.shipping_methods ?? [];
  if (!methods.length) {
    // A service (installation) needs no delivery, and then there is nothing the choice must fit.
    return draft.items?.some((i) => i.requires_shipping) ? { refusal: NO_SHIPPING } : { choice };
  }
  const ids = methods.map((m) => m.shipping_option_id).filter((id): id is string => !!id);
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "shipping_option",
    fields: ["id", "service_zone.fulfillment_set.type"],
    filters: { id: ids },
  });
  const options = data as unknown as {
    id: string;
    service_zone?: { fulfillment_set?: { type?: string } };
  }[];
  const types = methods.map(
    (m) =>
      options.find((o) => o.id === m.shipping_option_id)?.service_zone?.fulfillment_set?.type ??
      "unknown",
  );
  if (!paymentShippingError([CHOICES[choice]], types)) return { choice };
  return {
    refusal:
      choice === "showroom" ? NEEDS_PICKUP : needsDelivery(methods[types.indexOf("pickup")]!.name),
  };
}

/**
 * After `holdOrderLock` on `POST /admin/payment-collections/:id/mark-as-paid`: no money on a draft,
 * for any role. It has no payment method yet, and its total can still change.
 */
export async function refuseMoneyOnDraft(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const orderId = res.locals.lockedOrderId as string | undefined;
  if (!orderId || !(await readDraft(req.scope, orderId))) return next();
  refuse(res, STILL_DRAFT);
}
