import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ORDER_BUSY_MESSAGE, orderBusyMessage } from "../order-busy";

// The text of Medusa's error handler for every conflict (framework/http/middlewares/error-handler).
const MEDUSA_CONFLICT = {
  code: "invalid_state_error",
  type: "conflict",
  message:
    "The request conflicted with another request. You may retry the request with the provided Idempotency-Key.",
};

function answer(statusCode: number, body: unknown) {
  const sent: unknown[] = [];
  const res = { statusCode, json: (b: unknown) => sent.push(b) } as unknown as MedusaResponse;
  orderBusyMessage({} as MedusaRequest, res, () => res.json(body as never));
  return sent[0];
}

describe("orderBusyMessage", () => {
  it("a taken order lock tells staff to try again", () => {
    expect(answer(409, MEDUSA_CONFLICT)).toEqual({
      code: "order_busy",
      type: "conflict",
      message: ORDER_BUSY_MESSAGE,
    });
  });

  it("every other answer is left as it is", () => {
    const own = { type: "conflict", message: "This order was already refunded." };
    expect(answer(409, own)).toBe(own);
    expect(answer(200, { order: { id: "order_1" } })).toEqual({ order: { id: "order_1" } });
    expect(answer(400, MEDUSA_CONFLICT)).toBe(MEDUSA_CONFLICT);
    expect(answer(409, null)).toBeNull();
  });
});
