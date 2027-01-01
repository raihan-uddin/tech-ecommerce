import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { resetRateLimits } from "../../rate-limit";
import { reopenBeforeComplete } from "../failed-payment-routes";

jest.mock("../failed-payment", () => ({ hasWaitingPayment: async () => true }));

/** "Was it paid?" of a cart that waits for its gateway; true when the question goes on. */
async function ask(id: string, ip = "203.0.113.1") {
  const next = jest.fn();
  const res = { setHeader: jest.fn(), status: jest.fn().mockReturnThis(), json: jest.fn() };
  await reopenBeforeComplete(
    { method: "POST", ip, params: { id }, scope: {} } as unknown as MedusaRequest,
    res as unknown as MedusaResponse,
    next,
  );
  if (!next.mock.calls.length) expect(res.status).toHaveBeenCalledWith(429);
  return next.mock.calls.length === 1;
}

describe("the limit on asking whether a waiting payment was paid (issue 2270)", () => {
  beforeEach(() => {
    delete process.env.REDIS_URL;
    resetRateLimits();
  });

  it("one cart over its own limit does not use up the address it shares", async () => {
    let passed = 0;
    for (let i = 0; i < 700; i++) if (await ask("cart_1")) passed++;
    expect(passed).toBe(30);
    expect(await ask("cart_2")).toBe(true);
  });

  it("many carts of one address: 600 questions together, other addresses go on", async () => {
    let passed = 0;
    for (let i = 0; i < 630; i++) if (await ask(`cart_${i % 30}`)) passed++;
    expect(passed).toBe(600);
    expect(await ask("cart_new")).toBe(false);
    expect(await ask("cart_new", "203.0.113.2")).toBe(true);
  });
});
