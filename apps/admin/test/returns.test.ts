import { describe, expect, it } from "vitest";
import {
  BOARD_LIMIT,
  boardCards,
  boardRows,
  cancelledPath,
  cardSteps,
  columnOf,
  idGroups,
  messageBody,
  notChargedBody,
  notComingBody,
  notComingReasons,
  receiveBodies,
  replacementRows,
  noticesPath,
  orderIdsOf,
  ordersPath,
  returnsPath,
  type Notices,
  type OrderBrief,
  type ReturnRow,
} from "../src/lib/returns.ts";

// Issues 437, 440: the returns board (A14 145:2215), first slice.
const A = "order_01JG3Z8Q4W5E6R7T8Y9W0V1005";
const B = "order_01JG3Z8Q4W5E6R7T8Y9W0V1023";

const row = (id: string, order: string, extra: Partial<ReturnRow> = {}): ReturnRow => ({
  id,
  display_id: 400,
  order_id: order,
  status: "open",
  created_at: "2027-01-01T08:00:00.000Z",
  items: [
    { item_id: "ordli_a", quantity: 1, reason: { label: "Faulty on arrival" }, note: "Dead" },
  ],
  ...extra,
});

const notices = (n: Partial<Notices>): Notices => ({ returns: [], replacements: [], ...n });
const ret = (id: string, state: Notices["returns"][number]["state"], byCustomer = true) => ({
  id,
  state,
  begun_at: "2027-01-01T08:00:00.000Z",
  message: null,
  by_customer: byCustomer,
  partly_received: false,
  shown: true,
});

describe("paths", () => {
  it("asks for the open returns only, newest first, one page for every role", () => {
    const q = new URL(`http://x${returnsPath()}`).searchParams;
    expect(q.getAll("status")).toEqual(["open", "requested", "partially_received", "received"]);
    expect(q.get("order")).toBe("-created_at");
    expect(q.get("limit")).toBe(String(BOARD_LIMIT));
    expect(BOARD_LIMIT).toBeLessThanOrEqual(50);
    expect(q.get("fields")).toContain("items.reason.label");
  });

  it("reads cancelled returns apart, one page of their own", () => {
    const q = new URL(`http://x${cancelledPath()}`).searchParams;
    expect(q.getAll("status")).toEqual(["canceled"]);
    expect(q.get("limit")).toBe(String(BOARD_LIMIT));
    expect(q.get("fields")).toContain("exchange_id");
  });

  it("keeps only a replacement's cancelled return, and never lets cancelled ones push an open one off", () => {
    const cancelled = Array.from({ length: 50 }, (_, i) =>
      row(`c${i}`, B, { status: "canceled", exchange_id: i % 2 ? "exchange_1" : null }),
    );
    cancelled.push(row("c_claim", B, { status: "canceled", claim_id: "claim_1" }));
    const open = [row("r_open", A)];
    const rows = boardRows(open, cancelled);
    expect(rows[0]?.id).toBe("r_open");
    expect(rows).toHaveLength(1 + 25 + 1);
    expect(rows.every((r) => r.id === "r_open" || r.exchange_id || r.claim_id)).toBe(true);
    expect(replacementRows([row("x", A, { status: "canceled" })])).toEqual([]);
    // A return listed in both reads is shown once.
    expect(boardRows([row("c1", B, { exchange_id: "exchange_1" })], cancelled)).toHaveLength(26);
  });

  it("reads the orders in groups of at most one page", () => {
    const ids = Array.from({ length: 2 * BOARD_LIMIT + 1 }, (_, i) => `order_${i}`);
    expect(idGroups(ids).map((g) => g.length)).toEqual([BOARD_LIMIT, BOARD_LIMIT, 1]);
    expect(idGroups([])).toEqual([]);
  });

  it("reads the board's orders in one call, by id", () => {
    const q = new URL(`http://x${ordersPath([A, B])}`).searchParams;
    expect(q.getAll("id")).toEqual([A, B]);
    expect(q.get("limit")).toBe("2");
    expect(noticesPath(A)).toBe(`/admin/orders/${A}/return-notices`);
  });

  it("each order once, in list order", () => {
    expect(orderIdsOf([row("r1", A), row("r2", B), row("r3", A)])).toEqual([A, B]);
  });
});

describe("columnOf", () => {
  it("puts each state the server gives in one column; declined and closed are not on the board", () => {
    expect(columnOf("asked")).toBe("requested");
    expect(columnOf("accepted")).toBe("on_way");
    expect(columnOf("replacement_waiting")).toBe("on_way");
    expect(columnOf("received")).toBe("received");
    expect(columnOf("refund_noted")).toBe("received");
    expect(columnOf("replacement_part")).toBe("received");
    expect(columnOf("finished")).toBe("closed");
    expect(columnOf("replacement_closed")).toBe("closed");
    expect(columnOf("declined")).toBeNull();
    expect(columnOf("closed")).toBeNull();
  });
});

describe("boardCards", () => {
  const order: OrderBrief = {
    id: A,
    display_id: 1095,
    shipping_address: { first_name: "Sadia", last_name: "Islam", phone: "01710000000" },
    items: [{ id: "ordli_a", title: "4MP Dome Camera", product_title: "4MP Dome Camera" }],
  };

  it("joins each return with its state and its order", () => {
    const cards = boardCards(
      [row("r1", A)],
      new Map([[A, notices({ returns: [ret("r1", "asked")] })]]),
      new Map([[A, order]]),
    );
    expect(cards).toEqual([
      expect.objectContaining({
        id: "r1",
        orderNumber: 1095,
        kind: "return",
        stage: "asked",
        column: "requested",
        customer: "Sadia Islam",
        phone: "01710000000",
        items: [
          {
            itemId: "ordli_a",
            title: "4MP Dome Camera",
            quantity: 1,
            remaining: 1,
            reason: "Faulty on arrival",
            note: "Dead",
          },
        ],
        replacement: null,
      }),
    ]);
  });

  it("shows a replacement's return with its kind", () => {
    const cards = boardCards(
      [row("r2", B, { exchange_id: "exchange_1", status: "requested" })],
      new Map([
        [
          B,
          notices({
            replacements: [
              {
                id: "r2",
                kind: "exchange",
                state: "waiting",
                owed: 0,
                sent_back: false,
                reason: null,
                not_charged: 0,
              },
            ],
          }),
        ],
      ]),
      new Map(),
    );
    expect(cards.map((c) => [c.kind, c.stage, c.column, c.customer])).toEqual([
      ["exchange", "replacement_waiting", "on_way", null],
    ]);
    expect(cards[0]!.replacement).toEqual({ owed: 0, sentBack: false, notCharged: 0 });
  });

  it("leaves out a staff draft, a return whose order did not answer, and a declined one", () => {
    const cards = boardCards(
      [row("draft", A), row("lost", B), row("gone", A)],
      new Map([[A, notices({ returns: [ret("gone", "declined")] })]]),
      new Map([[A, order]]),
    );
    expect(cards).toEqual([]);
  });
});

describe("cardSteps", () => {
  const left = (remaining: number) => [
    { itemId: "a", title: "", quantity: 2, remaining, reason: null, note: null },
  ];
  const steps = (stage: Parameters<typeof cardSteps>[0]["stage"], byCustomer = true, r = 1) =>
    cardSteps({ stage, byCustomer, items: left(r) });

  it("offers what the old admin offers, in its order", () => {
    expect(steps("asked")).toEqual(["accept", "decline"]);
    expect(steps("accepted")).toEqual(["receive", "cancel"]);
    expect(steps("accepted", false)).toEqual(["receive"]);
    expect(steps("received")).toEqual(["receive", "finish"]);
    expect(steps("received", true, 0)).toEqual(["finish"]);
    expect(steps("refund_noted", true, 0)).toEqual(["finish"]);
    expect(steps("finished", true, 0)).toEqual(["reopen"]);
    expect(steps("replacement_waiting", false)).toEqual(["receive", "not_coming"]);
    expect(steps("replacement_part", false)).toEqual(["receive", "finish_part"]);
    expect(steps("replacement_part_finished", false, 0)).toEqual(["reopen"]);
    expect(steps("replacement_closed", false, 0)).toEqual(["not_charged"]);
    expect(steps("declined")).toEqual([]);
  });
});

describe("receiveBodies", () => {
  const lines = [
    { itemId: "ordli_a", remaining: 2 },
    { itemId: "ordli_b", remaining: 1 },
  ];
  it("sends good pieces to receive-items and damaged ones to dismiss-items", () => {
    expect(
      receiveBodies(lines, {
        ordli_a: { good: 1, damaged: 1 },
        ordli_b: { good: 0, damaged: 0 },
      }),
    ).toEqual({
      receive: { items: [{ id: "ordli_a", quantity: 1 }] },
      dismiss: { items: [{ id: "ordli_a", quantity: 1 }] },
    });
    expect(receiveBodies(lines, { ordli_b: { good: 0, damaged: 1 } })).toEqual({
      receive: null,
      dismiss: { items: [{ id: "ordli_b", quantity: 1 }] },
    });
  });
  it("refuses nothing counted, more than is still to come, and parts of a piece", () => {
    expect(receiveBodies(lines, {})).toBeNull();
    expect(receiveBodies(lines, { ordli_a: { good: 2, damaged: 1 } })).toBeNull();
    expect(receiveBodies(lines, { ordli_a: { good: 1.5, damaged: 0 } })).toBeNull();
    expect(receiveBodies(lines, { ordli_a: { good: -1, damaged: 2 } })).toBeNull();
    expect(receiveBodies(lines, { ordli_a: { good: Number.NaN, damaged: 0 } })).toBeNull();
  });
});

describe("a replacement's steps", () => {
  it("not coming: the server's figure unchanged, a note only when given or needed", () => {
    expect(notComingBody("customer_keeps", 3690, "", false)).toEqual({
      reason: "customer_keeps",
      owed: 3690,
    });
    expect(notComingBody("other", 0, "  Called twice. ", false)).toEqual({
      reason: "other",
      owed: 0,
      note: "Called twice.",
    });
    expect(notComingBody("", 10, "", false)).toBeNull();
    expect(notComingBody("other", 10, "x".repeat(1001), false)).toBeNull();
  });
  it("sent back: only lost, and only with a note", () => {
    expect(notComingReasons(true)).toEqual(["lost"]);
    expect(notComingReasons(false)).toHaveLength(4);
    expect(notComingBody("lost", 10, "", true)).toBeNull();
    expect(notComingBody("customer_keeps", 10, "note", true)).toBeNull();
    expect(notComingBody("lost", 10, "Courier lost it.", true)).toEqual({
      reason: "lost",
      owed: 10,
      note: "Courier lost it.",
    });
  });
  it("not charged: a reason and the server's figure", () => {
    expect(notChargedBody("faulty", 3690)).toEqual({ reason: "faulty", amount: 3690 });
    expect(notChargedBody("", 3690)).toBeNull();
    expect(notChargedBody("agreed", 0)).toBeNull();
  });
});

describe("messageBody", () => {
  it("sends the trimmed message, nothing when empty, and refuses more than 500 characters", () => {
    expect(messageBody("  Sorry  ")).toEqual({ message: "Sorry" });
    expect(messageBody("   ")).toBe("none");
    expect(messageBody("ব".repeat(500))).toEqual({ message: "ব".repeat(500) });
    expect(messageBody("x".repeat(501))).toBeNull();
  });
});
