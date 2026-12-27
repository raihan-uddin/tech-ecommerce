import path from "node:path";

type Subscriber = ((event: unknown) => Promise<unknown>) & { subscriberId?: string };
type Bus = { subscribe(this: object, event: unknown, run: Subscriber, context?: object): object };

/** Medusa's in-memory event bus, whose class its package does not export. */
function busClass(): { prototype: Bus } {
  const medusa = path.dirname(require.resolve("@medusajs/medusa/package.json"));
  const bus = require.resolve("@medusajs/event-bus-local", { paths: [medusa] });
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- a file inside Medusa's package
  return require(path.join(path.dirname(bus), "services/event-bus-local.js")).default;
}

/** Longer than any subscriber needs; one that a test holds back on purpose must not stop the file. */
const LIMIT_MS = 5000;

/**
 * Tests only (issue 2094). The event bus does not wait for its subscribers, and the test runner
 * replaces the database before each test: a subscriber of the test before, still at work, then lost
 * its connection, and now and then the next test failed in its preparation. The returned function
 * waits until no subscriber is at work.
 *
 * The shop is not affected: only the integration tests' setup calls this.
 */
export function trackSubscribers() {
  const { prototype } = busClass();
  const { subscribe } = prototype;
  const running = new Set<Promise<unknown>>();
  prototype.subscribe = function (event, run, context) {
    const tracked: Subscriber = (data) => {
      const job = (async () => run(data))();
      const done: Promise<unknown> = job
        .catch(() => undefined) // the bus logs it
        .then(() => running.delete(done));
      running.add(done);
      return job;
    };
    tracked.subscriberId = run.subscriberId;
    return subscribe.call(this, event, tracked, context);
  };
  return async () => {
    let late = false;
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        late = true;
        resolve();
      }, LIMIT_MS);
    });
    // Again: one subscriber's work can start another's.
    while (running.size && !late) await Promise.race([limit, Promise.all(running)]);
    clearTimeout(timer);
  };
}
