import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import matrix from "../default-matrix.json" with { type: "json" };
import { canCant, DEFAULT_ROLES, KEY_LABELS, PERMISSION_KEYS, type RoleKey } from "../src/index.ts";

// Column order of the owner-confirmed table in data-model.md §2.9.
const COLUMNS: RoleKey[] = [
  "owner",
  "manager",
  "order_manager",
  "sales_showroom",
  "warehouse_stock",
  "accounts",
  "content_seo",
  "writer",
  "support_readonly",
  "developer",
];

/** Parses the "Default role matrix" markdown table into role → sorted keys. */
function matrixFromDocs(): Record<string, string[]> {
  const doc = readFileSync(
    new URL("../../../docs/architecture/data-model.md", import.meta.url),
    "utf8",
  );
  const section = doc.split("#### Default role matrix")[1]!.split("\n\n")[1]!;
  const out: Record<string, string[]> = Object.fromEntries(COLUMNS.map((r) => [r, []]));
  for (const line of section.split("\n").slice(2)) {
    const cells = line.split("|").slice(1, -1);
    const keys = [...cells[0]!.matchAll(/`([a-z_.]+)`/g)].map((m) => m[1]!);
    cells.slice(1).forEach((cell, i) => {
      if (cell.includes("✔")) out[COLUMNS[i]!]!.push(...keys);
    });
  }
  for (const r of COLUMNS) out[r]!.sort();
  return out;
}

describe("default role matrix (#281)", () => {
  it("matches the owner-confirmed table in data-model.md §2.9", () => {
    const fromJson = Object.fromEntries(
      COLUMNS.map((r) => [r, [...DEFAULT_ROLES[r].permissions].sort()]),
    );
    expect(fromJson).toEqual(matrixFromDocs());
  });

  it("has exactly the ten default roles; only Developer is disabled by default", () => {
    expect(Object.keys(DEFAULT_ROLES).sort()).toEqual([...COLUMNS].sort());
    expect(COLUMNS.filter((r) => DEFAULT_ROLES[r].disabled_by_default)).toEqual(["developer"]);
  });

  it("every granted key is a known key; only Owner can refund, only Owner and Accounts can export the audit log", () => {
    for (const r of COLUMNS) {
      for (const k of DEFAULT_ROLES[r].permissions) expect(PERMISSION_KEYS).toContain(k);
    }
    const holders = (k: string) => COLUMNS.filter((r) => DEFAULT_ROLES[r].permissions.includes(k));
    expect(holders("refunds.create")).toEqual(["owner"]);
    expect(holders("cost.edit")).toEqual(["owner"]);
    expect(holders("audit.export")).toEqual(["owner", "accounts"]);
    expect(holders("builder.edit")).toEqual(["owner", "developer"]);
    // Sales reports (issue 452, owner 2 Jan 2027): Owner, Manager and Accounts.
    expect(holders("reports.view")).toEqual(["owner", "manager", "accounts"]);
    // Developer gets these only when the Owner adds them to one support access (issue 291).
    expect(holders("settings.edit")).toEqual(["owner"]);
    expect(holders("integrations.keys.edit")).toEqual(["owner"]);
    expect(holders("cost.view")).toEqual(["owner", "manager", "accounts", "developer"]);
  });

  it("what a key needs is a known key, and every default role has it (#287)", () => {
    for (const [k, needs] of Object.entries(matrix.needs)) {
      expect(matrix.keys).toContain(k);
      for (const n of needs) {
        expect(matrix.keys).toContain(n);
        for (const [role, r] of Object.entries(matrix.roles)) {
          if (r.permissions.includes(k))
            expect([role, r.permissions]).toEqual([role, expect.arrayContaining([n])]);
        }
      }
    }
  });

  it("keys the shop's own roles never get (#287) are known keys the Developer role lacks too, but for the door facts", () => {
    expect(matrix.custom_role_denied).toHaveLength(7);
    for (const k of matrix.custom_role_denied) {
      expect(PERMISSION_KEYS).toContain(k);
      // `builder.edit` also changes what a door lock does in a power cut: Owner and our support.
      expect([k, DEFAULT_ROLES.developer.permissions.includes(k)]).toEqual([
        k,
        k === "builder.edit",
      ]);
    }
  });

  it("every role and key has EN and বাংলা texts, and can / can't lists", () => {
    for (const k of PERMISSION_KEYS) {
      expect(KEY_LABELS[k]!.en).toBeTruthy();
      expect(KEY_LABELS[k]!.bn).toMatch(/[ঀ-৿]/);
    }
    for (const r of COLUMNS) {
      const role = DEFAULT_ROLES[r];
      for (const t of [role.name, role.description]) {
        expect(t.en).toBeTruthy();
        expect(t.bn).toMatch(/[ঀ-৿]/);
      }
      for (const locale of ["en", "bn"] as const) {
        const { can, cannot } = canCant(r, locale);
        expect(can.length + cannot.length).toBe(PERMISSION_KEYS.length);
        expect(can.length).toBe(role.permissions.length);
      }
    }
    expect(canCant("sales_showroom", "en").cannot).toContain("View cost prices and margins");
  });
});
