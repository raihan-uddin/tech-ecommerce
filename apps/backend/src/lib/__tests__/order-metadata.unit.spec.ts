import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { holdOrderMetadataLock, orderMetadataLockKey } from "../order-metadata";

// Issue 1563: the core order route's lock (holdOrderMetadataLock).

function setup(body: unknown, acquire: jest.Mock = jest.fn().mockResolvedValue(undefined)) {
  const release = jest.fn().mockResolvedValue(true);
  const locking = { acquire, release };
  const req = {
    body,
    params: { id: "order_1" },
    scope: { resolve: () => locking },
  } as unknown as MedusaRequest;
  const listeners: Record<string, (() => void)[]> = {};
  const end = jest.fn();
  const res = {
    end,
    on: (event: string, fn: () => void) => (listeners[event] ??= []).push(fn),
    emit: (event: string) => (listeners[event] ?? []).forEach((fn) => fn()),
  };
  const next = jest.fn();
  const run = () => holdOrderMetadataLock(req, res as unknown as MedusaResponse, next);
  return { acquire, release, res, end, next, run };
}

describe("holdOrderMetadataLock", () => {
  afterEach(() => jest.useRealTimers());

  it("skips the lock when the body has no metadata key", async () => {
    for (const body of [undefined, {}, { email: "a@b.test" }]) {
      const t = setup(body);
      await t.run();
      expect(t.next).toHaveBeenCalledTimes(1);
      expect(t.acquire).not.toHaveBeenCalled();
    }
  });

  it("takes the order's lock whenever the body has a metadata key, even null", async () => {
    for (const metadata of [null, {}, { pickup_ready: null }]) {
      const t = setup({ metadata });
      await t.run();
      expect(t.acquire).toHaveBeenCalledWith(orderMetadataLockKey("order_1"), {
        ownerId: expect.stringMatching(/^order-route:/),
        expire: 30,
      });
      expect(t.next).toHaveBeenCalledTimes(1);
    }
  });

  it("releases once, when the handler responds, not when the client disconnects", async () => {
    const t = setup({ metadata: { pickup_ready: null } });
    await t.run();
    const ownerId = t.acquire.mock.calls[0][1].ownerId;

    t.res.emit("close"); // client aborted: the handler may still be writing
    expect(t.release).not.toHaveBeenCalled();

    (t.res as unknown as MedusaResponse).end();
    (t.res as unknown as MedusaResponse).end();
    t.res.emit("finish");
    expect(t.end).toHaveBeenCalledTimes(2);
    expect(t.release).toHaveBeenCalledTimes(1);
    expect(t.release).toHaveBeenCalledWith(orderMetadataLockKey("order_1"), { ownerId });
  });

  it("waits for a held lock and goes on once it is free", async () => {
    jest.useFakeTimers();
    const acquire = jest
      .fn()
      .mockRejectedValueOnce(new Error("taken"))
      .mockRejectedValueOnce(new Error("taken"))
      .mockResolvedValue(undefined);
    const t = setup({ metadata: { pickup_ready: null } }, acquire);
    const done = t.run();
    await jest.advanceTimersByTimeAsync(250);
    await done;
    expect(acquire).toHaveBeenCalledTimes(3);
    expect(t.next).toHaveBeenCalledTimes(1);
  });

  it("gives up after 10 s and does not call the handler", async () => {
    jest.useFakeTimers();
    const acquire = jest.fn().mockRejectedValue(new Error("taken"));
    const t = setup({ metadata: { pickup_ready: null } }, acquire);
    const done = t.run().then(
      () => "resolved",
      (e: Error) => e.message,
    );
    await jest.advanceTimersByTimeAsync(9_900);
    expect(t.next).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(200);
    expect(await done).toBe("taken");
    expect(acquire).toHaveBeenCalledTimes(101);
    expect(t.next).not.toHaveBeenCalled();
    expect(t.release).not.toHaveBeenCalled();
  });
});
