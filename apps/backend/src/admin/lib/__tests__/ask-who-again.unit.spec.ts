import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { askWhoAgain } from "../permissions";

const MINUTE = 60_000;

describe("the system status page asks who the staff member is until it knows (#1821)", () => {
  let asked: number;
  let answer: () => Promise<unknown>;
  let queries: QueryClient;
  let leave: () => void;
  let stop: () => void;

  beforeEach(async () => {
    jest.useFakeTimers();
    asked = 0;
    answer = () => Promise.reject(new Error("no answer"));
    queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    leave = new QueryObserver(queries, {
      queryKey: ["me-permissions"],
      queryFn: () => {
        asked++;
        return answer();
      },
    }).subscribe(() => undefined);
    await jest.advanceTimersByTimeAsync(10);
    stop = askWhoAgain(queries, MINUTE);
    expect(asked).toBe(1);
  });
  afterEach(() => {
    stop();
    leave();
    queries.clear();
    jest.useRealTimers();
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

  it("also when the last question still hangs", async () => {
    answer = () => new Promise(() => undefined);
    await jest.advanceTimersByTimeAsync(2 * MINUTE);
    expect(asked).toBe(3);
  });

  it("not after the page is left", async () => {
    await jest.advanceTimersByTimeAsync(MINUTE);
    expect(asked).toBe(2);
    stop();
    await jest.advanceTimersByTimeAsync(10 * MINUTE);
    expect(asked).toBe(2);
  });
});
