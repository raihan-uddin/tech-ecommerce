import path from "node:path";
import type { DirtyProducts } from "../../src/lib/search/dirty";
import type * as Gather from "../../src/lib/search/gather";

type Subscriber = ((event: unknown) => Promise<unknown>) & { subscriberId?: string };
type Bus = { subscribe(this: object, event: unknown, run: Subscriber, context?: object): object };

/** Medusa's in-memory event bus, whose class its package does not export. */
function busClass(): { prototype: Bus } {
  const medusa = path.dirname(require.resolve("@medusajs/medusa/package.json"));
  const bus = require.resolve("@medusajs/event-bus-local", { paths: [medusa] });
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- a file inside Medusa's package
  return require(path.join(path.dirname(bus), "services/event-bus-local.js")).default;
}

/** Longer than any of this work needs; what a test holds back on purpose must not stop the file. */
const LIMIT_MS = 5000;

/** The subscribers at work. */
const running = new Set<Promise<unknown>>();

/** Products that wait for the end of a pause (the search server was down) are nobody's work now. */
const NONE_WAIT = { waiting: async () => 0 } as DirtyProducts;

/**
 * Whether the search gatherer is at work or about to start. A subscriber only marks products; the
 * gatherer writes them a moment later, on its own timer. Loaded here, not at the top: a spec's
 * `jest.mock` must come before the app's files.
 */
async function gathering() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- see above
  const { searchGathered } = require("../../src/lib/search/gather") as typeof Gather;
  return !(await searchGathered(NONE_WAIT));
}

/**
 * Tests only (issue 2094). The event bus does not wait for its subscribers, and the test runner
 * replaces the database before each test and takes the app down after the last one: work of a test
 * that had ended then lost its database or its container, and now and then a test failed for it.
 * `workDone` waits until no subscriber and no search gathering is at work.
 *
 * The shop is not affected: only the integration tests' setup calls this.
 */
export function trackSubscribers() {
  const { prototype } = busClass();
  const { subscribe } = prototype;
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
}

/**
 * Runs after every test. A spec whose own `afterEach` takes away what the work needs (a mocked
 * search server) calls it there first: that one runs before the shared one.
 */
export async function workDone() {
  const end = Date.now() + LIMIT_MS;
  // Again: one subscriber's work can start another's, or the gathering.
  while ((running.size || (await gathering())) && Date.now() < end)
    await new Promise((r) => setTimeout(r, 10));
}
