/**
 * Returns board (issues 437 and 440, A14 145:2215), first slice: the shop's open returns and the
 * returns of replacements (exchanges and claims), by how far they are, on existing routes only.
 *
 * - Medusa's GET /admin/returns names the returns and their products (newest BOARD_LIMIT).
 * - GET /admin/orders/:id/return-notices says how each stands, as staff and the customer see it
 *   (lib/order-return.ts returnState on the server): this screen works out no state itself.
 * - Medusa's GET /admin/orders (by id) gives each order's number, customer and product names.
 *
 * Brand-warranty repairs ("At service centre", "Ready for pickup") have no data yet: issue 347's
 * claim tracker is a new table, left to a second slice.
 *
 * Second slice (issue 437): accepting, receiving (good and damaged pieces) and a replacement's
 * steps, with the bodies the old admin sends. Refunds stay in the old admin: no route works out
 * what a return should refund, and the refund route takes an amount staff type.
 */

/** The newest returns the board reads: one page of orders for every role (rbac/guard.ts caps 50). */
export const BOARD_LIMIT = 50;

/** What staff may write to the customer when declining or cancelling (lib/return-notice.ts). */
export const RETURN_MESSAGE_MAX = 500;

/** Medusa's return statuses the board reads as its main page (newest BOARD_LIMIT). */
const OPEN_STATUSES = ["open", "requested", "partially_received", "received"] as const;

const LIST_FIELDS = [
  "id",
  "display_id",
  "order_id",
  "status",
  "created_at",
  "received_at",
  "exchange_id",
  "claim_id",
  "items.item_id",
  "items.quantity",
  "items.received_quantity",
  "items.damaged_quantity",
  "items.note",
  "items.reason.label",
].join(",");

function listPath(statuses: readonly string[]): `/admin/${string}` {
  const q = new URLSearchParams();
  for (const s of statuses) q.append("status", s);
  q.set("fields", LIST_FIELDS);
  q.set("order", "-created_at");
  q.set("limit", String(BOARD_LIMIT));
  q.set("offset", "0");
  return `/admin/returns?${q.toString()}`;
}

/** The open returns: their own page, so cancelled ones never push one off the board. */
export const returnsPath = (): `/admin/${string}` => listPath(OPEN_STATUSES);

/**
 * Cancelled returns, read apart from the open ones. Only a replacement's (exchange or claim) may
 * still have a step (replacement_closed: the amount to waive); a customer's cancelled return has
 * no column. Medusa's list cannot filter by exchange or claim, so `replacementRows` keeps those.
 */
export const cancelledPath = (): `/admin/${string}` => listPath(["canceled"]);

export const replacementRows = (rows: readonly ReturnRow[]): ReturnRow[] =>
  rows.filter((r) => Boolean(r.exchange_id || r.claim_id));

/** The rows the board shows: every open return, then the cancelled replacements, each once. */
export function boardRows(
  open: readonly ReturnRow[],
  cancelled: readonly ReturnRow[],
): ReturnRow[] {
  const seen = new Set(open.map((r) => r.id));
  return [...open, ...replacementRows(cancelled).filter((r) => !seen.has(r.id))];
}

export const noticesPath = (orderId: string): `/admin/${string}` =>
  `/admin/orders/${orderId}/return-notices`;

const ORDER_FIELDS = [
  "id",
  "display_id",
  "shipping_address.first_name",
  "shipping_address.last_name",
  "shipping_address.phone",
  "items.id",
  "items.title",
  "items.product_title",
].join(",");

/** The board's order ids in groups of BOARD_LIMIT: each group is one page for every role. */
export function idGroups(ids: readonly string[]): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < ids.length; i += BOARD_LIMIT) out.push(ids.slice(i, i + BOARD_LIMIT));
  return out;
}

/** One group of the board's orders in one read (at most BOARD_LIMIT ids). */
export function ordersPath(ids: readonly string[]): `/admin/${string}` {
  const q = new URLSearchParams();
  for (const id of ids) q.append("id", id);
  q.set("fields", ORDER_FIELDS);
  q.set("limit", String(Math.max(1, ids.length)));
  q.set("offset", "0");
  return `/admin/orders?${q.toString()}`;
}

/** DELETE declines a customer's request; POST (with `{}`) accepts it (Medusa's confirm). */
export const declinePath = (id: string): `/admin/${string}` => `/admin/returns/${id}/request`;
export const acceptPath = declinePath;
/** POST begins receiving, DELETE drops a receive that was begun and not confirmed. */
export const receivePath = (id: string): `/admin/${string}` => `/admin/returns/${id}/receive`;
export const receiveItemsPath = (id: string): `/admin/${string}` =>
  `/admin/returns/${id}/receive-items`;
export const dismissItemsPath = (id: string): `/admin/${string}` =>
  `/admin/returns/${id}/dismiss-items`;
export const receiveConfirmPath = (id: string): `/admin/${string}` =>
  `/admin/returns/${id}/receive/confirm`;
export const notComingPath = (id: string): `/admin/${string}` => `/admin/returns/${id}/not-coming`;
export const notChargedPath = (id: string): `/admin/${string}` =>
  `/admin/returns/${id}/not-charged`;
export const cancelPath = (id: string): `/admin/${string}` => `/admin/returns/${id}/cancel`;
export const noticePath = (id: string): `/admin/${string}` => `/admin/returns/${id}/notice`;

/** One row of GET /admin/returns with LIST_FIELDS. */
export type ReturnRow = {
  id: string;
  display_id: number;
  order_id: string;
  status: string;
  created_at: string;
  received_at?: string | null;
  exchange_id?: string | null;
  claim_id?: string | null;
  items?: {
    item_id: string;
    quantity: number;
    received_quantity?: number | null;
    damaged_quantity?: number | null;
    note?: string | null;
    reason?: { label?: string | null } | null;
  }[];
};

/** A return the customer reads about (GET /admin/orders/:id/return-notices `returns`). */
export type NoticeReturn = {
  id: string;
  state: "asked" | "accepted" | "received" | "refund_noted" | "finished" | "declined" | "closed";
  begun_at: string;
  message: string | null;
  by_customer: boolean;
  partly_received: boolean;
  shown: boolean;
};

/** The return of an exchange or claim (same answer, `replacements`). */
export type NoticeReplacement = {
  id: string;
  kind: "exchange" | "claim";
  state: "waiting" | "part" | "part_finished" | "closed";
  owed: number;
  sent_back: boolean;
  reason: string | null;
  not_charged: number;
};

export type Notices = { returns: NoticeReturn[]; replacements: NoticeReplacement[] };

export type OrderBrief = {
  id: string;
  display_id: number;
  shipping_address?: {
    first_name?: string | null;
    last_name?: string | null;
    phone?: string | null;
  } | null;
  items?: { id: string; title?: string | null; product_title?: string | null }[];
};

export const COLUMNS = ["requested", "on_way", "received", "closed"] as const;
export type Column = (typeof COLUMNS)[number];

export type Stage = NoticeReturn["state"] | `replacement_${NoticeReplacement["state"]}`;

/** Where a state stands on the board; declined and closed-before-arrival are not on it. */
export function columnOf(stage: Stage): Column | null {
  switch (stage) {
    case "asked":
      return "requested";
    case "accepted":
    case "replacement_waiting":
      return "on_way";
    case "received":
    case "refund_noted":
    case "replacement_part":
      return "received";
    case "finished":
    case "replacement_part_finished":
    case "replacement_closed":
      return "closed";
    default:
      return null;
  }
}

export type Card = {
  id: string;
  number: number;
  orderId: string;
  orderNumber: number | null;
  kind: "return" | "exchange" | "claim";
  stage: Stage;
  column: Column;
  byCustomer: boolean;
  partly: boolean;
  customer: string | null;
  phone: string | null;
  begunAt: string;
  items: {
    itemId: string;
    title: string;
    quantity: number;
    /** Pieces still to come back: asked for, less those received or received damaged. */
    remaining: number;
    reason: string | null;
    note: string | null;
  }[];
  /** A replacement's figures, as the server works them out (lib/replacement-return.ts). */
  replacement: { owed: number; sentBack: boolean; notCharged: number } | null;
};

export const fullName = (o: OrderBrief | undefined): string | null =>
  [o?.shipping_address?.first_name, o?.shipping_address?.last_name]
    .map((s) => s?.trim())
    .filter(Boolean)
    .join(" ") || null;

/**
 * The board's cards: each listed return with the state its order's answer gives it. A return with
 * no state there (a return staff are still putting together), or whose order did not answer, is
 * left out. Newest first.
 */
export function boardCards(
  rows: readonly ReturnRow[],
  notices: ReadonlyMap<string, Notices>,
  orders: ReadonlyMap<string, OrderBrief>,
): Card[] {
  return rows.flatMap((r): Card[] => {
    const n = notices.get(r.order_id);
    if (!n) return [];
    const own = n.returns.find((x) => x.id === r.id);
    const repl = own ? undefined : n.replacements.find((x) => x.id === r.id);
    const stage: Stage | null = own ? own.state : repl ? `replacement_${repl.state}` : null;
    const column = stage ? columnOf(stage) : null;
    if (!stage || !column) return [];
    const order = orders.get(r.order_id);
    const titles = new Map(
      (order?.items ?? []).map((i) => [i.id, i.product_title || i.title || ""]),
    );
    return [
      {
        id: r.id,
        number: r.display_id,
        orderId: r.order_id,
        orderNumber: order?.display_id ?? null,
        kind: repl ? repl.kind : "return",
        stage,
        column,
        byCustomer: own?.by_customer ?? false,
        partly: own?.partly_received ?? repl?.state === "part",
        customer: fullName(order),
        phone: order?.shipping_address?.phone ?? null,
        begunAt: r.created_at,
        items: (r.items ?? []).map((i) => ({
          itemId: i.item_id,
          title: titles.get(i.item_id) || "",
          quantity: i.quantity,
          remaining: Math.max(
            0,
            i.quantity - (i.received_quantity ?? 0) - (i.damaged_quantity ?? 0),
          ),
          reason: i.reason?.label ?? null,
          note: i.note ?? null,
        })),
        replacement: repl
          ? { owed: repl.owed, sentBack: repl.sent_back, notCharged: repl.not_charged }
          : null,
      },
    ];
  });
}

/** The distinct orders of the listed returns, in list order. */
export const orderIdsOf = (rows: readonly ReturnRow[]): string[] => [
  ...new Set(rows.map((r) => r.order_id)),
];

export type Step =
  | "accept"
  | "decline"
  | "cancel"
  | "receive"
  | "finish"
  | "reopen"
  | "not_coming"
  | "finish_part"
  | "not_charged";

/**
 * What staff can do with a card here, in the order shown: the old admin's return card
 * (admin/lib/order-returns.ts returnAction), its replacement card (components/replacement-return.tsx)
 * and Medusa's own accept and receive. `receive` only while pieces are still to come.
 */
export function cardSteps(card: Pick<Card, "stage" | "byCustomer" | "items">): Step[] {
  const more = card.items.some((i) => i.remaining > 0);
  const receive: Step[] = more ? ["receive"] : [];
  switch (card.stage) {
    case "asked":
      return ["accept", "decline"];
    case "accepted":
      return [...receive, ...(card.byCustomer ? (["cancel"] as const) : [])];
    case "received":
    case "refund_noted":
      return [...receive, "finish"];
    case "finished":
    case "replacement_part_finished":
      return ["reopen"];
    case "replacement_waiting":
      return [...receive, "not_coming"];
    case "replacement_part":
      return [...receive, "finish_part"];
    case "replacement_closed":
      return ["not_charged"];
    default:
      return [];
  }
}

/** Why the old product of a replacement will not come back (lib/replacement-return.ts). */
export const NOT_COMING = ["customer_keeps", "lost", "unreachable", "other"] as const;
export type NotComing = (typeof NOT_COMING)[number];
/** Why the customer does not pay for it. */
export const NOT_CHARGED = ["faulty", "lost", "agreed", "other"] as const;
export type NotCharged = (typeof NOT_CHARGED)[number];
/** A staff note, as the order's notes take it. */
export const NOTE_MAX = 1000;

/**
 * The reasons a replacement's return can be closed with. One marked as sent back to the shop
 * can only be given up as lost, with a note (the server refuses anything else).
 */
export const notComingReasons = (sentBack: boolean): readonly NotComing[] =>
  sentBack ? ["lost"] : NOT_COMING;

/**
 * POST not-coming: the reason, the server's own `owed` sent back unchanged (the server refuses
 * another figure: the page was out of date), and the note when one is needed or given.
 */
export function notComingBody(
  reason: NotComing | "",
  owed: number,
  note: string,
  sentBack: boolean,
): { reason: NotComing; owed: number; note?: string } | null {
  const text = note.trim();
  if (!reason || !notComingReasons(sentBack).includes(reason)) return null;
  if ([...text].length > NOTE_MAX) return null;
  if (sentBack && !text) return null;
  return { reason, owed, ...(text ? { note: text } : {}) };
}

/** POST not-charged: the reason and the server's own figure, unchanged. */
export function notChargedBody(
  reason: NotCharged | "",
  amount: number,
): { reason: NotCharged; amount: number } | null {
  return reason && amount > 0 ? { reason, amount } : null;
}

/** Pieces of one line as staff count them on arrival. */
export type Count = { good: number; damaged: number };

/**
 * The two bodies of a receive: good pieces go back to stock (receive-items), damaged ones do
 * not (dismiss-items). Null when a count is not a whole number, more than is still to come, or
 * nothing at all was counted. An empty list is not sent.
 */
export function receiveBodies(
  items: readonly Pick<Card["items"][number], "itemId" | "remaining">[],
  counts: Readonly<Record<string, Count>>,
): {
  receive: { items: { id: string; quantity: number }[] } | null;
  dismiss: { items: { id: string; quantity: number }[] } | null;
} | null {
  const good: { id: string; quantity: number }[] = [];
  const damaged: { id: string; quantity: number }[] = [];
  for (const line of items) {
    const c = counts[line.itemId] ?? { good: 0, damaged: 0 };
    const whole = (n: number) => Number.isInteger(n) && n >= 0;
    if (!whole(c.good) || !whole(c.damaged) || c.good + c.damaged > line.remaining) return null;
    if (c.good) good.push({ id: line.itemId, quantity: c.good });
    if (c.damaged) damaged.push({ id: line.itemId, quantity: c.damaged });
  }
  if (!good.length && !damaged.length) return null;
  return {
    receive: good.length ? { items: good } : null,
    dismiss: damaged.length ? { items: damaged } : null,
  };
}

/** The message body, or null when it is too long. Empty text sends nothing. */
export function messageBody(text: string): { message: string } | null | "none" {
  const message = text.trim();
  if (!message) return "none";
  return [...message].length <= RETURN_MESSAGE_MAX ? { message } : null;
}
