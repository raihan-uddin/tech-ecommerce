import path from "node:path";

type Save = (this: object, key: string, ...rest: unknown[]) => Promise<unknown>;
type Storage = {
  new (deps: object): { save: (key: string, ...rest: unknown[]) => Promise<unknown> };
  prototype: { save: Save };
};

/** Medusa's storage of workflow progress, which its package does not export. */
export function storageClass(): Storage {
  const medusa = path.dirname(require.resolve("@medusajs/medusa/package.json"));
  const engine = require.resolve("@medusajs/workflow-engine-inmemory", { paths: [medusa] });
  const file = path.join(path.dirname(engine), "utils/workflow-orchestrator-storage.js");
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- a file inside Medusa's package
  return require(file).InMemoryDistributedTransactionStorage;
}

/**
 * Tests only (issue 2084). Steps of a workflow that run side by side each save its progress.
 * Medusa's in-memory engine refuses a save while another one of the same workflow runs, and the
 * workflow gives up after three short tries: on a busy machine a request then fails by chance, with
 * `Updating Status from "ok" to "temp_failure" is not allowed`, and half its work stays. Here a
 * save waits for the one before it instead.
 *
 * The shop is not affected: it runs the Redis engine (medusa-config.ts), which has no such lock.
 */
export function saveInTurn() {
  const { prototype } = storageClass();
  const { save } = prototype;
  // Per storage: the last save of each workflow run.
  const last = new WeakMap<object, Map<string, Promise<void>>>();
  prototype.save = function (key, ...rest) {
    if (!last.has(this)) last.set(this, new Map());
    const saves = last.get(this)!;
    const mine = (saves.get(key) ?? Promise.resolve()).then(() => save.call(this, key, ...rest));
    const done = mine.then(
      () => undefined,
      () => undefined,
    );
    saves.set(key, done);
    void done.then(() => saves.get(key) === done && saves.delete(key));
    return mine;
  };
}
