import type { Text } from "./i18n";

// The card "Returns: what the customer reads" on the order page (issue 1835).

/** GET /admin/orders/:id/return-notices. */
export type OrderReturnView = {
  id: string;
  state: "asked" | "accepted" | "received" | "finished" | "declined" | "closed";
  begun_at: string;
  message: string | null;
  /** The customer asked for it (staff did not begin it). */
  by_customer: boolean;
  /** Only some of its products came back so far. */
  partly_received: boolean;
  /** The customer sees it; an old refusal goes once there is a newer return. */
  shown: boolean;
};

/** The return of an exchange or claim, `replacements` in the same answer (issue 2003). */
export type ReplacementReturnView = {
  id: string;
  kind: "exchange" | "claim";
  state: "waiting" | "part" | "part_finished" | "closed";
  /** Whole taka the customer has to pay once the return is closed. */
  owed: number;
  /** The parcel with the old product is marked as sent. */
  sent_back: boolean;
  reason: "customer_keeps" | "lost" | "unreachable" | "other" | null;
  /** Whole taka that can still be taken off for the old product. */
  not_charged: number;
};

export const RETURN_MESSAGE_MAX = 500;

/**
 * The storefront's own texts (`returnRequest` in apps/storefront/messages), so the preview shows
 * exactly what the customer will read; the unit test compares them.
 */
export const CUSTOMER_TEXTS: Record<"declined" | "closed" | "finished" | "message", Text> = {
  declined: {
    en: "We could not accept this return request. Please call us if you have a question.",
    bn: "এই রিটার্নের অনুরোধটি আমরা গ্রহণ করতে পারিনি। কোনো প্রশ্ন থাকলে আমাদের কল করুন।",
  },
  closed: {
    en: "This return was closed. Please call us if you have a question.",
    bn: "এই রিটার্নটি বন্ধ করা হয়েছে। কোনো প্রশ্ন থাকলে আমাদের কল করুন।",
  },
  finished: {
    en: "Our team has finished its work on this return. If anything is still open for you, or you have a question, please call us.",
    bn: "এই রিটার্ন নিয়ে আমাদের টিমের কাজ শেষ হয়েছে। আপনার দিক থেকে কিছু বাকি থাকলে বা কোনো প্রশ্ন থাকলে আমাদের কল করুন।",
  },
  message: { en: "Message from the shop", bn: "দোকানের মেসেজ" },
};

/**
 * What staff can do with a return here. `decline` and `cancel` also call Medusa's own route;
 * `edit` changes the message afterwards. null = nothing (a return staff began, still on its way).
 */
export function returnAction(
  r: OrderReturnView,
): "decline" | "cancel" | "edit" | "finish" | "reopen" | null {
  switch (r.state) {
    case "asked":
      return "decline";
    case "accepted":
      return r.by_customer ? "cancel" : null;
    case "declined":
    case "closed":
      return "edit";
    case "received":
      return "finish";
    case "finished":
      return "reopen";
  }
}
