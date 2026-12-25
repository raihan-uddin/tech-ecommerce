import { storageClass } from "./helpers/save-in-turn";

/** The test setup itself (issue 2084): saves of one workflow run wait for each other. */
describe("workflow progress in tests", () => {
  const storage = (saveToDb: (data: { name: string }) => Promise<void>) => {
    const Storage = storageClass();
    return Object.assign(
      new Storage({ workflowExecutionService: { list: async () => [] }, logger: console }),
      { saveToDb },
    );
  };
  const progress = (name: string, state = "not_started") => ({
    name,
    flow: { state, transactionId: "auto-1", steps: {}, metadata: {} },
    context: {},
    errors: [],
  });

  it("five steps that save at the same moment, with a slow database: all are saved, in order", async () => {
    const saved: string[] = [];
    let running = 0;
    const store = storage(async ({ name }) => {
      expect(++running).toBe(1);
      await new Promise((r) => setTimeout(r, 50));
      running--;
      saved.push(name);
    });
    const names = ["a", "b", "c", "d", "e"];
    await Promise.all(names.map((name) => store.save("run-1", progress(name), 0, {})));
    expect(saved).toEqual(names);
  });

  it("a save that fails is reported, and the next one still runs", async () => {
    const store = storage(async ({ name }) => {
      if (name === "a") throw new Error("database down");
    });
    const [first, second] = await Promise.allSettled([
      store.save("run-1", progress("a"), 0, {}),
      store.save("run-1", progress("b"), 0, {}),
    ]);
    expect([first!.status, second!.status]).toEqual(["rejected", "fulfilled"]);
  });

  it("another workflow run does not wait", async () => {
    let release!: () => void;
    const store = storage(({ name }) =>
      name === "a" ? new Promise((r) => (release = r)) : Promise.resolve(),
    );
    const first = store.save("run-1", progress("a"), 0, {});
    await store.save("run-2", progress("b"), 0, {});
    release();
    await first;
  });
});
