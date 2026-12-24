import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { askWhoAgain, myPermissions } from "../permissions";
import { sdk } from "../sdk";

const MINUTE = 60_000;

describe("the system status page asks who the staff member is until it knows (#1821)", () => {
  let asked: number;
  /** The signal of each question, as the browser's fetch gets it. */
  let signals: (AbortSignal | null | undefined)[];
  let answer: () => Promise<unknown>;
  let queries: QueryClient;
  let leave: () => void;
  let stop: () => void;

  beforeEach(async () => {
    jest.useFakeTimers();
    asked = 0;
    signals = [];
    answer = () => Promise.reject(new Error("no answer"));
    queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    jest.spyOn(sdk.client, "fetch").mockImplementation((path, init) => {
      expect(path).toBe("/admin/me/permissions");
      asked++;
      signals.push(init?.signal);
      return answer() as never;
    });
    leave = new QueryObserver(queries, myPermissions).subscribe(() => undefined);
    await jest.advanceTimersByTimeAsync(10);
    stop = askWhoAgain(queries, MINUTE);
    expect(asked).toBe(1);
  });
  afterEach(() => {
    stop();
    leave();
    queries.clear();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it("every minute without an answer, and no more once there is one", async () => {
    await jest.advanceTimersByTimeAsync(3 * MINUTE);
    expect(asked).toBe(4);
    answer = async () => ({ role: "owner", permissions: ["settings.view"] });
    await jest.advanceTimersByTimeAsync(MINUTE);
    expect(asked).toBe(5);
    expect(queries.getQueryData(["me-permissions"])).toMatchObject({ role: "owner" });
    await jest.advanceTimersByTimeAsync(10 * MINUTE);
    expect(asked).toBe(5);
  });

  it("also when the last question still hangs: that one is ended, and leaving ends the last", async () => {
    answer = () => new Promise(() => undefined);
    await jest.advanceTimersByTimeAsync(3 * MINUTE);
    expect(asked).toBe(4);
    // The first one was answered with an error, so only the hanging ones count.
    const open = () => signals.slice(1).map((signal) => signal?.aborted === false);
    expect(open()).toEqual([false, false, true]);
    stop();
    leave();
    await jest.advanceTimersByTimeAsync(MINUTE);
    expect(asked).toBe(4);
    expect(signals.slice(1).map((signal) => signal?.aborted)).toEqual([true, true, true]);
  });

  it("not after the page is left", async () => {
    await jest.advanceTimersByTimeAsync(MINUTE);
    expect(asked).toBe(2);
    stop();
    await jest.advanceTimersByTimeAsync(10 * MINUTE);
    expect(asked).toBe(2);
  });
});
