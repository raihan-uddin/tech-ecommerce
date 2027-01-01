import { atMost, onePerKey } from "../at-most";

const busy = () => new Error("busy");
const soon = () => Date.now() + 20_000;
/** Work that ends when told to. */
function task() {
  let end!: (err?: Error) => void;
  const done = new Promise<void>((resolve, reject) => {
    end = (err) => (err ? reject(err) : resolve());
  });
  return { work: jest.fn(() => done), end };
}

describe("atMost", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("starts no more than its number, and the next in line when one ends, well or not", async () => {
    const line = atMost(2);
    const tasks = Array.from({ length: 5 }, task);
    const all = tasks.map((t) => line(soon(), busy, t.work).catch((e: Error) => e.message));
    const started = () => tasks.map((t) => t.work.mock.calls.length);
    expect(started()).toEqual([1, 1, 0, 0, 0]);
    tasks[1]!.end(new Error("failed"));
    await jest.advanceTimersByTimeAsync(0);
    expect(started()).toEqual([1, 1, 1, 0, 0]);
    tasks[0]!.end();
    tasks[2]!.end();
    await jest.advanceTimersByTimeAsync(0);
    expect(started()).toEqual([1, 1, 1, 1, 1]);
    tasks[3]!.end();
    tasks[4]!.end();
    expect(await Promise.all(all)).toEqual([undefined, "failed", undefined, undefined, undefined]);
    // All places are free again, and no more than those.
    const more = Array.from({ length: 3 }, task);
    more.forEach((t) => void line(soon(), busy, t.work));
    expect(more.map((t) => t.work.mock.calls.length)).toEqual([1, 1, 0]);
  });

  it("who waited too long never starts, also later, and takes nobody's place", async () => {
    const line = atMost(1);
    const [first, late, patient] = [task(), task(), task()];
    void line(soon(), busy, first!.work);
    const refused = line(Date.now() + 1000, busy, late!.work).catch((e: Error) => e.message);
    void line(soon(), busy, patient!.work);
    await jest.advanceTimersByTimeAsync(1000);
    expect(await refused).toBe("busy");
    first!.end();
    await jest.advanceTimersByTimeAsync(0);
    expect(patient!.work).toHaveBeenCalledTimes(1);
    patient!.end();
    await jest.advanceTimersByTimeAsync(60_000);
    expect(late!.work).not.toHaveBeenCalled();
  });
});

describe("onePerKey", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("a key waits for itself and takes one place; another key goes on; both waits end together", async () => {
    const keys = onePerKey();
    const places = atMost(2);
    const until = Date.now() + 1000;
    const press = (key: string, work: () => Promise<void>, end = until) =>
      keys(
        key,
        end,
        () => new Error("key"),
        () => places(end, () => new Error("place"), work),
      ).catch((e: Error) => e.message);
    const [a1, a2, a3, b, c] = Array.from({ length: 5 }, task);
    void press("a", a1!.work);
    const second = press("a", a2!.work);
    const third = press("a", a3!.work);
    void press("b", b!.work);
    const other = press("c", c!.work);
    await jest.advanceTimersByTimeAsync(600);
    expect([a1, a2, a3, b, c].map((t) => t!.work.mock.calls.length)).toEqual([1, 0, 0, 1, 0]);
    // "a" is free, but "c" was first in line for the place: the second press waits again.
    a1!.end();
    await jest.advanceTimersByTimeAsync(0);
    expect([a2, c].map((t) => t!.work.mock.calls.length)).toEqual([0, 1]);
    await jest.advanceTimersByTimeAsync(399);
    const waited = jest.fn();
    void Promise.all([second, third]).then(waited);
    expect(waited).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(await Promise.all([second, third])).toEqual(["place", "key"]);
    c!.end();
    b!.end(new Error("failed"));
    await other;
    // Everything was given back: each key starts at once, and two places are free.
    const more = Array.from({ length: 3 }, task);
    ["a", "b", "c"].forEach((key, i) => void press(key, more[i]!.work, soon()));
    await jest.advanceTimersByTimeAsync(0);
    expect(more.map((t) => t.work.mock.calls.length)).toEqual([1, 1, 0]);
    expect([a2, a3].map((t) => t!.work.mock.calls.length)).toEqual([0, 0]);
  });
});
