import { flushPurge, queuePurge } from "../cloudflare-purge";
import { revalidateStorefront } from "../settings/revalidate";
import { sendWaitingChanges } from "../storefront-revalidate";

// The server stops (issue 1823). Medusa's shutdown runs twice for one SIGTERM, and the first run
// to end stops the process.

const logger = { warn: jest.fn(), info: jest.fn() } as never;
const page = "https://shop.example/a";
const realFetch = global.fetch;
const saved = { ...process.env };
let sent: string[];
let answer: (() => void)[];

beforeEach(() => {
  jest.useFakeTimers();
  Object.assign(process.env, {
    CF_ZONE_ID: "zone",
    CF_PURGE_TOKEN: ["test", "purge"].join("-"),
    STOREFRONT_URL: "https://shop.example",
    REVALIDATE_SECRET: ["test", "sign"].join("-"),
  });
  sent = [];
  answer = [];
  // Every call waits until the test answers it.
  global.fetch = ((url: string | URL) => {
    const cloudflare = String(url).startsWith("https://api.cloudflare.com/");
    return new Promise<Response>((resolve) => {
      answer.push(() => {
        sent.push(cloudflare ? "purge" : "storefront");
        resolve(Response.json(cloudflare ? {} : { purge: [page] }));
      });
    });
  }) as never;
});
afterEach(async () => {
  global.fetch = realFetch;
  process.env = { ...saved };
  await flushPurge({});
  jest.useRealTimers();
});

const settled = async (p: Promise<unknown>) => {
  let done = false;
  void p.then(() => (done = true));
  await jest.advanceTimersByTimeAsync(0);
  return done;
};

describe("what is waiting when the server stops", () => {
  it("called twice at once, neither call ends before the slow purge is answered", async () => {
    queuePurge(logger, { urls: [page] });
    const first = sendWaitingChanges();
    const second = sendWaitingChanges();
    await jest.advanceTimersByTimeAsync(5000);
    expect(answer).toHaveLength(1);
    expect([await settled(first), await settled(second)]).toEqual([false, false]);
    answer[0]!();
    await Promise.all([first, second]);
    expect(sent).toEqual(["purge"]);
  });

  it("a storefront call and a purge that are already under way are waited for", async () => {
    void revalidateStorefront(["product:a"], logger);
    const stop = sendWaitingChanges();
    await jest.advanceTimersByTimeAsync(2500);
    expect(await settled(stop)).toBe(false);
    answer[0]!();
    await jest.advanceTimersByTimeAsync(0);
    expect(answer).toHaveLength(2); // the page it named is purged
    expect(await settled(stop)).toBe(false);
    answer[1]!();
    await stop;

    queuePurge(logger, { urls: [page] });
    void flushPurge();
    const again = sendWaitingChanges();
    expect(await settled(again)).toBe(false);
    answer[2]!();
    await again;
    expect(sent).toEqual(["storefront", "purge", "purge"]);
  });

  it("stops after 6 s when no answer comes, and can be called again", async () => {
    queuePurge(logger, { urls: [page] });
    const stop = sendWaitingChanges();
    await jest.advanceTimersByTimeAsync(5999);
    expect(await settled(stop)).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(await settled(stop)).toBe(true);
    answer[0]!();
    await sendWaitingChanges();
  });
});
