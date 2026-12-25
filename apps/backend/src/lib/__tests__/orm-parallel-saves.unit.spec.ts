import { readFileSync } from "node:fs";
import { join } from "node:path";
import { UnitOfWork } from "@medusajs/framework/mikro-orm/core";

/**
 * patches/@mikro-orm__core: saves that wait for another one in the same transaction end when that
 * one fails (issue 2108). Without the patch they wait forever. Fails when an upgrade loses it.
 */
const unit = (bad: number[]) => {
  let n = 0;
  return Object.assign(Object.create(UnitOfWork.prototype) as object, {
    working: false,
    flushQueue: [],
    postCommitCleanup() {},
    async doCommit() {
      const k = ++n;
      await new Promise((r) => setTimeout(r, 5));
      if (bad.includes(k)) throw new Error(`refused ${k}`);
    },
  }) as unknown as { commit(): Promise<void>; flushQueue: unknown[] };
};
const ends = (save: Promise<void>) =>
  Promise.race([
    save.then(
      () => "saved",
      (e: Error) => e.message,
    ),
    new Promise((r) => setTimeout(r, 500, "never ends")),
  ]);

it.each([
  ["all fine", [], ["saved", "saved", "saved"]],
  ["the first fails", [1], ["refused 1", "refused 1", "refused 1"]],
  ["a waiting one fails", [2], ["saved", "refused 2", "saved"]],
])("parallel saves: %s", async (_name, bad, expected) => {
  const uow = unit(bad);
  expect(await Promise.all([1, 2, 3].map(() => ends(uow.commit())))).toEqual(expected);
  expect(uow.flushQueue).toEqual([]);
  expect(await ends(uow.commit())).toBe("saved");
});

it("every installed copy has the patch", () => {
  const lock = readFileSync(join(__dirname, "../../../../../pnpm-lock.yaml"), "utf8");
  const snapshots = lock.slice(lock.indexOf("\nsnapshots:"));
  const copies = snapshots.match(/^ {2}'@mikro-orm\/core@.*$/gm);
  expect(copies).toHaveLength(1);
  expect(copies![0]).toContain("patch_hash=");
});
