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
 */

/** The newest returns the board reads: one page of orders for every role (rbac/guard.ts caps 50). */
export const BOARD_LIMIT = 50;

/** What staff may write to the customer when declining or cancelling (lib/return-notice.ts). */
export const RETURN_MESSAGE_MAX = 500;

/** Medusa's return statuses of a return still on the board; cancelled and declined ones are not. */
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
  "items.note",
  "items.reason.label",
].join(",");

export function returnsPath(): `/admin/${string}` {
  const q = new URLSearchParams();
  for (const s of OPEN_STATUSES) q.append("status", s);
  q.set("fields", LIST_FIELDS);
  q.set("order", "-created_at");
  q.set("limit", String(BOARD_LIMIT));
  q.set("offset", "0");
  return `/admin/returns?${q.toString()}`;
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

/** The board's orders in one read (at most BOARD_LIMIT ids, so one page for every role). */
export function ordersPath(ids: readonly string[]): `/admin/${string}` {
  const q = new URLSearchParams();
  for (const id of ids) q.append("id", id);
  q.set("fields", ORDER_FIELDS);
  q.set("limit", String(Math.max(1, ids.length)));
  q.set("offset", "0");
  return `/admin/orders?${q.toString()}`;
}

export const declinePath = (id: string): `/admin/${string}` => `/admin/returns/${id}/request`;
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
  items: { title: string; quantity: number; reason: string | null; note: string | null }[];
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
          title: titles.get(i.item_id) || "",
          quantity: i.quantity,
          reason: i.reason?.label ?? null,
          note: i.note ?? null,
        })),
      },
    ];
  });
}

/** The distinct orders of the listed returns, in list order. */
export const orderIdsOf = (rows: readonly ReturnRow[]): string[] => [
  ...new Set(rows.map((r) => r.order_id)),
];

/**
 * What staff can do with a card here; the old widget's rules (admin/lib/order-returns.ts
 * returnAction). `decline` and `cancel` call Medusa's own route, then save the message. Accepting,
 * receiving, refunding and a replacement's steps stay in the old admin for this slice.
 */
export function cardAction(
  card: Pick<Card, "stage" | "byCustomer">,
): "decline" | "cancel" | "finish" | "reopen" | null {
  switch (card.stage) {
    case "asked":
      return "decline";
    case "accepted":
      return card.byCustomer ? "cancel" : null;
    case "received":
    case "refund_noted":
      return "finish";
    case "finished":
      return "reopen";
    default:
      return null;
  }
}

/** The message body, or null when it is too long. Empty text sends nothing. */
export function messageBody(text: string): { message: string } | null | "none" {
  const message = text.trim();
  if (!message) return "none";
  return [...message].length <= RETURN_MESSAGE_MAX ? { message } : null;
}
