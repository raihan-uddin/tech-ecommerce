import { EventEmitter } from "node:events";
import { watchConnectionWaits } from "../connection-wait";

describe("watchConnectionWaits", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("logs a wait of more than 5 seconds, once a minute, and nothing when it is over", () => {
    const pool = Object.assign(new EventEmitter(), { max: 10, numUsed: () => 10 });
    const error = jest.fn();
    const check = watchConnectionWaits(pool, { error });
    pool.emit("acquireRequest", 1);
    pool.emit("acquireSuccess", 1);
    pool.emit("acquireRequest", 2);
    pool.emit("acquireRequest", 3);
    jest.advanceTimersByTime(5_000);
    check();
    expect(error).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1_000);
    check();
    check();
    expect(error.mock.calls).toEqual([
      [
        "[database] a request has waited more than 5 s for a connection: 2 waiting, 10 of 10 in use",
      ],
    ]);
    jest.advanceTimersByTime(60_000);
    check();
    expect(error).toHaveBeenCalledTimes(2);
    pool.emit("acquireSuccess", 2);
    pool.emit("acquireFail", 3);
    jest.advanceTimersByTime(120_000);
    check();
    expect(error).toHaveBeenCalledTimes(2);
  });
});
