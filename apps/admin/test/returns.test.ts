import { describe, expect, it } from "vitest";
import {
  BOARD_LIMIT,
  boardCards,
  cardAction,
  columnOf,
  messageBody,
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
          { title: "4MP Dome Camera", quantity: 1, reason: "Faulty on arrival", note: "Dead" },
        ],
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

describe("cardAction", () => {
  it("offers what the old admin's return card offers", () => {
    expect(cardAction({ stage: "asked", byCustomer: true })).toBe("decline");
    expect(cardAction({ stage: "accepted", byCustomer: true })).toBe("cancel");
    expect(cardAction({ stage: "accepted", byCustomer: false })).toBeNull();
    expect(cardAction({ stage: "received", byCustomer: true })).toBe("finish");
    expect(cardAction({ stage: "refund_noted", byCustomer: true })).toBe("finish");
    expect(cardAction({ stage: "finished", byCustomer: true })).toBe("reopen");
    expect(cardAction({ stage: "replacement_waiting", byCustomer: false })).toBeNull();
    expect(cardAction({ stage: "replacement_part", byCustomer: false })).toBeNull();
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
