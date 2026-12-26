import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  WATCH_DELAYS_MS,
  WATCH_TRIES,
  reloadPlacedOnce,
  watchPlacedOrder,
  type PlacedState,
} from "../src/lib/placed-order-watch.ts";

// The confirmation page's own asking while the placed order cannot be read (issue 2109).

let answer: PlacedState | Error = "waiting";
let hidden = false;
const ask = vi.fn(async () => {
  if (answer instanceof Error) throw answer;
  return answer;
});
const ready = vi.fn();
const reload = vi.fn();
class Outdated extends Error {}
/** random 0.5: exactly the listed waits. */
const start = () =>
  watchPlacedOrder({
    ask,
    ready,
    hidden: () => hidden,
    random: () => 0.5,
    outdated: (err) => err instanceof Outdated,
    reload,
  });
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  answer = "waiting";
  hidden = false;
  ask.mockClear();
  ready.mockClear();
  reload.mockClear();
});
afterEach(() => vi.useRealTimers());

describe("watching for the placed order", () => {
  it("waits longer each time: 5, 10, 20, then 30 s", async () => {
    start();
    const at: number[] = [];
    let total = 0;
    for (const wait of [...WATCH_DELAYS_MS, 30_000, 30_000]) {
      await pass(wait - 1);
      expect(ask).toHaveBeenCalledTimes(at.length);
      await pass(1);
      at.push((total += wait));
      expect(ask).toHaveBeenCalledTimes(at.length);
    }
    expect(at).toEqual([5000, 15_000, 35_000, 65_000, 95_000, 125_000]);
    expect(ready).not.toHaveBeenCalled();
  });

  it("the waits are spread by up to 15% either way", async () => {
    const early = watchPlacedOrder({ ask, ready, hidden: () => false, random: () => 0 });
    await pass(4249);
    expect(ask).toHaveBeenCalledTimes(0);
    await pass(1);
    expect(ask).toHaveBeenCalledTimes(1);
    early.stop();
    ask.mockClear();
    const late = watchPlacedOrder({ ask, ready, hidden: () => false, random: () => 1 });
    await pass(5749);
    expect(ask).toHaveBeenCalledTimes(0);
    await pass(1);
    expect(ask).toHaveBeenCalledTimes(1);
    late.stop();
  });

  it("offline or no answer: nothing is loaded, and it asks on", async () => {
    answer = new TypeError("Failed to fetch");
    start();
    await pass(5000 + 10_000 + 20_000);
    expect(ask).toHaveBeenCalledTimes(3);
    expect(ready).not.toHaveBeenCalled();
    answer = "ready";
    await pass(30_000);
    expect(ready).toHaveBeenCalledTimes(1);
  });

  it("ready loads the page and asks on: a load that still waits is not left alone", async () => {
    answer = "ready";
    start();
    await pass(5000);
    expect(ready).toHaveBeenCalledTimes(1);
    await pass(10_000);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(ready).toHaveBeenCalledTimes(2);
    answer = "waiting";
    await pass(20_000);
    expect(ask).toHaveBeenCalledTimes(3);
    expect(ready).toHaveBeenCalledTimes(2);
  });

  it("a tab older than the shop loads the whole page once; any other failure never", async () => {
    answer = new TypeError("Failed to fetch");
    const watch = start();
    await pass(5000 + 10_000);
    expect(reload).not.toHaveBeenCalled();
    answer = new Outdated();
    await pass(20_000);
    expect(reload).toHaveBeenCalledTimes(1);
    await pass(30_000 + 30_000);
    await watch.askNow();
    expect(ask).toHaveBeenCalledTimes(6);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(ready).not.toHaveBeenCalled();
  });

  it("that load happens once per tab, and not at all without storage", () => {
    const kept = new Map<string, string>();
    const storage = () => ({
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
    });
    reloadPlacedOnce(storage, reload);
    reloadPlacedOnce(storage, reload);
    expect(reload).toHaveBeenCalledTimes(1);
    reloadPlacedOnce(() => {
      throw new Error("no storage");
    }, reload);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("a hidden tab asks nothing; shown again it asks at once and goes on", async () => {
    const watch = start();
    hidden = true;
    watch.visibility();
    await pass(10 * 60_000);
    expect(ask).not.toHaveBeenCalled();
    hidden = false;
    watch.visibility();
    await pass(0);
    expect(ask).toHaveBeenCalledTimes(1);
    await pass(5000);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("the button asks now, one question at a time, and after the tries are used up too", async () => {
    const watch = start();
    const [a, b] = [watch.askNow(), watch.askNow()];
    expect(await a).toBe("waiting");
    expect(await b).toBe("waiting");
    expect(ask).toHaveBeenCalledTimes(1);
    await pass(WATCH_TRIES * 31_000);
    const asked = ask.mock.calls.length;
    expect(asked).toBe(WATCH_TRIES + 1);
    await pass(10 * 60_000);
    expect(ask).toHaveBeenCalledTimes(asked);
    answer = "ready";
    expect(await watch.askNow()).toBe("ready");
    expect(ready).toHaveBeenCalledTimes(1);
  });

  it("stopped (the page is left): nothing more is asked", async () => {
    const watch = start();
    watch.stop();
    watch.visibility();
    await pass(10 * 60_000);
    expect(ask).not.toHaveBeenCalled();
  });
});
