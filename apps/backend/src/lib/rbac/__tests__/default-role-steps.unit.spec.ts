import { readdirSync } from "node:fs";
import { join } from "node:path";
import { planDefaultRoleChange, type DefaultRoleChange } from "../default-role-changes";
import { MATRIX } from "../matrix";
import firstRelease from "./first-release-roles.json";

const DIR = join(__dirname, "../../../migration-scripts");
const FILES = readdirSync(DIR)
  .filter((f) => /default-roles-.*\.ts$/.test(f))
  .sort((a, b) => a.localeCompare(b)); // the order Medusa runs them in

const steps: DefaultRoleChange[] = FILES.map(
  (f) => (jest.requireActual(join(DIR, f)) as { change: DefaultRoleChange }).change,
);

const today = Object.fromEntries(
  Object.entries(MATRIX.roles).map(([role, def]) => [role, [...def.permissions].sort()]),
);

describe("steps that bring a change of the default roles to installed shops (issue 2023)", () => {
  it("the first release's roles plus every step give today's default roles", () => {
    const roles: Record<string, string[]> = structuredClone(firstRelease.roles);
    for (const step of steps) {
      for (const [role, keys] of Object.entries(step.add ?? {}))
        roles[role] = [...new Set([...(roles[role] ?? []), ...keys])];
      for (const [role, keys] of Object.entries(step.remove ?? {}))
        roles[role] = (roles[role] ?? []).filter((k) => !keys.includes(k));
    }
    for (const role of Object.keys(roles)) roles[role]!.sort();
    // Red here? A default role changed in packages/permissions/default-matrix.json without a
    // step. Add a file to src/migration-scripts (copy the newest `*-default-roles-*.ts`) that
    // names the rights the role gained (`add`) or lost (`remove`). Without it, shops that are
    // already installed never get the change. Always a new file: never change, rename or reuse
    // one that has been released. Medusa remembers a finished step by its file name, so a right
    // added to an old file never reaches the shops that ran it, and a renamed file runs again.
    expect(roles).toEqual(today);
  });

  it("every step has its own id, a dated file name and names known roles and rights", () => {
    expect(new Set(steps.map((s) => s.id)).size).toBe(steps.length);
    for (const f of FILES) expect(f).toMatch(/^\d{8}-default-roles-[a-z0-9-]+\.ts$/);
    for (const step of steps) {
      expect(step.id).toMatch(/^\d{4}-\d{2}-\d{2}-[a-z0-9-]+$/);
      for (const [role, keys] of [
        ...Object.entries(step.add ?? {}),
        ...Object.entries(step.remove ?? {}),
      ]) {
        expect(Object.keys(MATRIX.roles)).toContain(role);
        expect(keys.length).toBeGreaterThan(0);
        for (const k of keys) expect(MATRIX.keys).toContain(k);
      }
    }
  });
});

describe("planDefaultRoleChange", () => {
  const step: DefaultRoleChange = {
    id: "2099-01-01-test",
    add: { manager: ["media.view", "refunds.create"] },
    remove: { manager: ["cost.view", "prices.edit"] },
  };
  const now = ["media.view", "orders.view", "prices.edit"]; // today's defaults for the role

  it("adds what the role lacks, removes what it still has, and nothing else", () => {
    // orders.view was taken away in the shop: the step does not name it, so it stays away.
    expect(planDefaultRoleChange(step, "manager", ["cost.view", "prices.edit"], now)).toEqual({
      added: ["media.view"],
      removed: ["cost.view"],
      // refunds.create is not in today's defaults for the role: never added. prices.edit is in
      // them again: never removed.
      skipped: ["prices.edit", "refunds.create"],
    });
  });

  it("changes nothing the second time, and nothing for a role the step does not name", () => {
    expect(planDefaultRoleChange(step, "manager", ["media.view", "prices.edit"], now)).toEqual({
      added: [],
      removed: [],
      skipped: ["prices.edit", "refunds.create"],
    });
    expect(planDefaultRoleChange(step, "writer", ["cost.view"], [])).toEqual({
      added: [],
      removed: [],
      skipped: [],
    });
  });

  it("the sales reports step (issue 452) only adds, once, to Owner, Manager and Accounts", () => {
    const { change } = jest.requireActual(join(DIR, "20270101-default-roles-sales-reports.ts")) as {
      change: DefaultRoleChange;
    };
    expect(change.remove).toBeUndefined();
    for (const role of ["owner", "manager", "accounts"]) {
      const defaults = MATRIX.roles[role]!.permissions;
      // A shop that took rights away by hand keeps them away; only reports.view is added.
      expect(planDefaultRoleChange(change, role, ["orders.view"], defaults)).toEqual({
        added: ["reports.view"],
        removed: [],
        skipped: [],
      });
      // A second run finds it there and changes nothing.
      expect(planDefaultRoleChange(change, role, ["reports.view"], defaults)).toEqual({
        added: [],
        removed: [],
        skipped: [],
      });
    }
    expect(Object.keys(change.add ?? {}).sort()).toEqual(["accounts", "manager", "owner"]);
  });
});
