import { cartNeedsRedis, TRY_AGAIN } from "../redis-outage";
import { checkRedis } from "../redis-check";

jest.mock("../redis-check");
const redis = jest.mocked(checkRedis);

// What the shopper is told when Redis is lost during the request (issue 1797). The outages
// themselves are in integration-tests/http/cart-redis-outage.spec.ts.

const before = process.env.REDIS_URL;
beforeAll(() => {
  process.env.REDIS_URL = "redis://redis.test";
});
afterAll(() => {
  if (before === undefined) delete process.env.REDIS_URL;
  else process.env.REDIS_URL = before;
});

/** Answers `status` and `body`; the shopper gets what is returned. */
async function answer(lost: boolean, status: number, body: object) {
  redis.mockResolvedValue("ok");
  const json = jest.fn();
  const res = {
    statusCode: 200,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json,
  };
  const req = { method: "POST", scope: { resolve: () => ({ warn: () => undefined }) } };
  await cartNeedsRedis(req as never, res as never, () => undefined);
  if (lost) {
    redis.mockResolvedValue("down");
    await new Promise((r) => setTimeout(r, 700)); // the next look at Redis
  }
  res.status(status).json(body);
  return [res.statusCode, json.mock.calls[0]![0]];
}

const PAID = { type: "not_allowed", code: "cart_paid", message: "already paid" };
const NO_LOCK = { type: "conflict", message: "Timed-out acquiring lock." };

it("lost: a missing lock or an error is 'try again', a real refusal is shown as it is", async () => {
  expect(await answer(true, 409, NO_LOCK)).toEqual([503, TRY_AGAIN]);
  expect(await answer(true, 500, { type: "unknown_error" })).toEqual([503, TRY_AGAIN]);
  expect(await answer(true, 409, PAID)).toEqual([409, PAID]);
});

it("answered in another way than res.json: the watch stops, no second answer", async () => {
  jest.useFakeTimers();
  try {
    redis.mockResolvedValue("ok");
    const json = jest.fn();
    const res = { headersSent: false, status: () => res, json };
    const req = { method: "POST", scope: { resolve: () => ({ warn: () => undefined }) } };
    await cartNeedsRedis(req as never, res as never, () => undefined);
    res.headersSent = true;
    redis.mockClear().mockResolvedValue("down");
    await jest.advanceTimersByTimeAsync(10_000);
    expect(json).not.toHaveBeenCalled();
    expect(redis).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

it("not lost: every answer is passed on", async () => {
  expect(await answer(false, 409, NO_LOCK)).toEqual([409, NO_LOCK]);
  expect(await answer(false, 409, PAID)).toEqual([409, PAID]);
});
