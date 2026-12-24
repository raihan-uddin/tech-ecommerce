import { describe, expect, it } from "vitest";
import { DEFAULT_BUILDER_SETTINGS, type BuilderSettings } from "../src/builder.ts";
import type { EngineContext, Part } from "../src/builder-parts.ts";
import type { DoorType, SecurityAnswers, SecurityResult } from "../src/builder-security.ts";
import { evaluateSecurity, requestedItem } from "../src/builder-security-engine.ts";
import { SAFETY_TEXTS } from "../src/builder-security-texts.ts";

// Security Package Builder rules (issue 606; spec §2.6).

const part = (
  id: string,
  price: number | null,
  attributes: Part["attributes"] = {},
  extra: Partial<Part> = {},
): Part => ({
  product_id: `prod_${id}`,
  variant_id: id,
  title: id,
  path: `/${id}`,
  thumbnail: null,
  sku: id,
  brand: null,
  price,
  stock: "in",
  available: 50,
  attributes,
  ...extra,
});
const both = { terminal_functions: ["access", "attendance"], door_relay: true };
const PARTS: Part[] = [
  part("terminal", 9000, both),
  part("terminal-dear", 12000, both),
  part("clock", 4000, { terminal_functions: ["attendance"], door_relay: false }),
  part("terminal-unknown-relay", 3000, { terminal_functions: ["access", "attendance"] }),
  part("maglock", 2500, { lock_fail_mode: "fail_safe" }),
  part("strike", 1800, { lock_fail_mode: "fail_secure" }),
  part("mystery-lock", 1500),
  part("u-bracket", 600, { bracket_type: "u" }),
  part("zl-bracket", 700, { bracket_type: "zl" }),
  part("exit", 300),
  part("psu", 1100),
  part("battery", 1400),
  part("cat6", 25, {}, { available: 1000 }),
];
/** The catalogue with some parts changed. */
const stock = (changes: Record<string, Partial<Part>>) =>
  PARTS.map((p) => ({ ...p, ...changes[p.variant_id] }));

type Security = BuilderSettings["security"];
const context = (security: Partial<Security> = {}, over: Partial<EngineContext> = {}) => {
  const d = structuredClone(DEFAULT_BUILDER_SETTINGS);
  d.accessories.cat6_per_m = "cat6";
  d.installation.pricing = "bands";
  d.security = {
    doors: {
      glass: { lock: "maglock", bracket: "u-bracket" },
      wooden: { lock: "maglock", bracket: "zl-bracket" },
      metal: { lock: "maglock", bracket: null },
      shutter: { lock: null, bracket: null },
    },
    accessories: { exit_button: "exit", power_supply: "psu", backup_battery: "battery" },
    cable_m_per_door: 20,
    installation_per_door: 1500,
    ...security,
  };
  return { settings: d, installs: true, min_margin_pct: 0, now: "2026-12-24T00:00:00Z", ...over };
};
const door = (type: DoorType, count = 1) => [{ type, count }];
const access = (
  doors: { type: DoorType; count: number }[],
  over: Partial<Extract<SecurityAnswers, { doors: unknown }>> = {},
): SecurityAnswers => ({
  place: "office",
  purpose: "access_attendance",
  doors,
  escape_door: false,
  ...over,
});
const run = (answers: SecurityAnswers, parts = PARTS, ctx = context()) =>
  evaluateSecurity({ answers }, parts, ctx);
const lines = (r: SecurityResult) => r.lines.map((l) => [l.role, l.variant_id, l.quantity]);
const says = (r: SecurityResult, id: string) => r.checks.filter((c) => c.id === id);

describe("a complete package", () => {
  it("two glass doors: a terminal, lock, U-bracket, button and supply each, cable, installation", () => {
    const r = run(access(door("glass", 2), { backup_power: true }));
    expect(r.status).toBe("ok");
    expect(lines(r)).toEqual([
      ["terminal", "terminal", 2],
      ["bracket", "u-bracket", 2],
      ["lock", "maglock", 2],
      ["exit_button", "exit", 2],
      ["power_supply", "psu", 2],
      ["cable", "cat6", 40],
      ["backup_battery", "battery", 2],
    ]);
    const items = 2 * (9000 + 600 + 2500 + 300 + 1100 + 1400) + 40 * 25;
    expect(r.totals).toEqual({ currency: "BDT", items, installation: 3000, total: items + 3000 });
    expect(r.installation.mode).toBe("per_door");
    expect(r.actions).toEqual([]);
  });

  it("attendance only: one terminal (its relay does not matter), no lock, installation by phone", () => {
    const r = run({ place: "office", purpose: "attendance" });
    expect(lines(r)).toEqual([["terminal", "terminal-unknown-relay", 1]]);
    expect([r.status, r.installation.mode, r.totals.total]).toEqual(["ok", "phone", 3000]);
  });

  it("a fail-safe lock always gets the backup power advice", () => {
    expect(says(run(access(door("metal"))), "backup_power")).toMatchObject([
      { level: "warn", message: SAFETY_TEXTS.opens_in_power_cut },
    ]);
    const none = run(
      access(door("metal"), { backup_power: true }),
      stock({ battery: { stock: "out" } }),
    );
    expect(says(none, "backup_power")[0]!.level).toBe("warn");
    expect(none.lines.some((l) => l.role === "backup_battery")).toBe(false);
  });
});

describe("glass always gets a U-bracket", () => {
  it.each([
    ["none chosen", null, {}],
    ["another shape", "zl-bracket", {}],
    ["no shape known", "u-bracket", { "u-bracket": { attributes: {} } }],
    ["no longer sold", "gone", {}],
    ["out of stock", "u-bracket", { "u-bracket": { stock: "out" as const } }],
  ])("%s: never a finished package, and no other bracket", (_n, bracket, changes) => {
    const ctx = context();
    ctx.settings.security.doors.glass.bracket = bracket;
    const r = run(access(door("glass")), stock(changes), ctx);
    expect(r.status).toBe("incomplete");
    expect(r.lines.some((l) => l.role === "bracket")).toBe(false);
    expect(r.actions).toContain("ask_engineer");
  });

  it("in every finished package with glass doors, one per glass door", () => {
    for (const others of [[], door("wooden", 2), door("metal")]) {
      const r = run(access([...door("glass", 3), ...others]));
      expect(r.status).toBe("ok");
      expect(r.lines.find((l) => l.variant_id === "u-bracket")?.quantity).toBe(3);
    }
  });
});

describe("whatever could shut people in ends in Ask an engineer", () => {
  const lock = (id: string) => {
    const ctx = context();
    ctx.settings.security.doors.metal.lock = id;
    return ctx;
  };
  const noButton = context({
    accessories: { exit_button: null, power_supply: "psu", backup_battery: "battery" },
  });
  it.each<[string, () => SecurityResult, string]>([
    [
      "a lock that stays locked",
      () => run(access(door("metal")), PARTS, lock("strike")),
      "stays_locked",
    ],
    [
      "a lock nobody knows",
      () => run(access(door("metal")), PARTS, lock("mystery-lock")),
      "power_cut_unknown",
    ],
    ["no exit button chosen", () => run(access(door("metal")), PARTS, noButton), "no_exit_button"],
    [
      "exit button sold out",
      () => run(access(door("metal")), stock({ exit: { stock: "out" } })),
      "no_exit_button",
    ],
    [
      "a fire or escape door",
      () => run(access(door("metal"), { escape_door: true })),
      "escape_door",
    ],
    [
      "the fire door question not answered",
      () => run(access(door("metal"), { escape_door: undefined as never })),
      "escape_door",
    ],
  ])("%s", (_n, build, text) => {
    const r = build();
    expect(r.status).toBe("incomplete");
    expect(r.actions).toContain("ask_engineer");
    expect(r.checks).toContainEqual(
      expect.objectContaining({
        level: "block",
        message: SAFETY_TEXTS[text as keyof typeof SAFETY_TEXTS],
      }),
    );
    expect(r.installation.amount).toBeNull();
  });

  it("also with a requested lock, a backup battery and other good doors in the package", () => {
    const answers = access([...door("glass"), ...door("metal")], { backup_power: true });
    for (const parts of [PARTS, stock({ maglock: { stock: "out" } })]) {
      expect(run(answers, parts, lock("strike")).status).toBe("incomplete");
      expect(run(answers, parts, noButton).status).toBe("incomplete");
    }
  });

  it("a door type without a lock in the settings, and more doors than the limit", () => {
    for (const doors of [door("shutter"), door("glass", 17), []]) {
      const r = run(access(doors));
      expect([r.status, r.actions]).toEqual(["incomplete", ["ask_engineer"]]);
    }
  });
});

describe("a requested lock is never charged", () => {
  const out = stock({ maglock: { stock: "out", available: 0 } });

  it("is in no line and no total; the rest can be bought; installation is by phone", () => {
    const answers = access([...door("glass"), ...door("metal")]);
    const r = run(answers, out);
    const inStock = run(answers);
    expect(r.status).toBe("ok");
    expect(r.requested).toMatchObject([{ role: "lock", variant_id: "maglock", quantity: 2 }]);
    expect(lines(r)).toEqual(lines(inStock).filter(([role]) => role !== "lock"));
    expect(r.totals.items).toBe(inStock.totals.items - 2 * 2500);
    expect(r.totals.items).toBe(r.lines.reduce((n, l) => n + l.unit_price * l.quantity, 0));
    expect([r.totals.total, r.installation.mode]).toEqual([r.totals.items, "phone"]);
    expect(says(r, "requested")).toHaveLength(1);
  });

  it("no answer about it holds an amount, also when a priced line is spread into it", () => {
    const priced = run(access(door("metal"))).lines.find((l) => l.role === "lock")!;
    expect(priced.total).toBe(2500);
    const item = requestedItem({ ...priced, quantity: 1 }, { en: "x", bn: "x" });
    const keys = ["product_id", "variant_id", "title", "path", "thumbnail", "quantity"];
    expect(Object.keys(item).sort()).toEqual([...keys, "role", "reason"].sort());
    for (const r of run(access(door("metal")), out).requested) {
      expect(Object.keys(r).sort()).toEqual(Object.keys(item).sort());
    }
  });

  it("doors that share a lock are counted together", () => {
    const three = stock({ maglock: { stock: "low", available: 3 } });
    const r = run(access([...door("glass", 2), ...door("wooden", 2)]), three);
    expect(r.requested).toMatchObject([{ quantity: 4 }]);
    expect(r.lines.some((l) => l.role === "lock")).toBe(false);
  });

  it("only the lock: any other part sold out leaves the package incomplete", () => {
    for (const id of ["u-bracket", "exit"]) {
      const r = run(access(door("glass")), stock({ [id]: { stock: "out" } }));
      expect([id, r.status, r.requested]).toEqual([id, "incomplete", []]);
    }
  });

  it("a lock without a price is an engineer's job, not a request", () => {
    const r = run(access(door("metal")), stock({ maglock: { price: null } }));
    expect([r.status, r.requested]).toEqual(["incomplete", []]);
  });
});

describe("terminals", () => {
  const pick = (variant_id: string, parts = PARTS) =>
    evaluateSecurity(
      { answers: access(door("metal")), picks: { terminal: { variant_id } } },
      parts,
      context(),
    );

  it("one whose relay is unknown is never chosen, and staff see what is missing", () => {
    const r = run(
      access(door("metal")),
      PARTS.filter((p) => !p.variant_id.match(/^terminal(-dear)?$/)),
    );
    expect(r.status).toBe("incomplete");
    expect(says(r, "missing_part")[0]!.missing_data).toEqual([{ key: "door_relay", products: 1 }]);
    expect(r.actions).toEqual(["ask_engineer", "request_product"]);
  });

  it("the customer's own: kept when it fits, blocks when it does not, replaced when sold out", () => {
    expect(lines(pick("terminal-dear"))[0]).toEqual(["terminal", "terminal-dear", 1]);
    for (const id of ["terminal-unknown-relay", "clock"]) expect(pick(id).status).toBe("blocked");
    const r = pick("terminal-dear", stock({ "terminal-dear": { stock: "out" } }));
    expect(r.status).toBe("ok");
    expect(r.swaps).toMatchObject([
      { role: "terminal", from: { variant_id: "terminal-dear" }, to: { variant_id: "terminal" } },
    ]);
  });
});

describe("installation and prices", () => {
  it.each<[string, SecurityResult["installation"]["mode"], EngineContext]>([
    [
      "phone pricing wins over a price per door",
      "phone",
      (() => {
        const c = context();
        c.settings.installation.pricing = "phone";
        return c;
      })(),
    ],
    ["no price per door", "phone", context({ installation_per_door: null })],
    ["the shop does not install", "off", context({}, { installs: false })],
  ])("%s", (_n, mode, ctx) => {
    const r = run(access(door("metal")), PARTS, ctx);
    expect(r.installation).toMatchObject({ mode, amount: null });
    expect(r.totals.total).toBe(r.totals.items);
  });

  it("self-install and travel outside Dhaka", () => {
    const self = run(access(door("metal"), { installation: { choice: "self" } }));
    expect(self.installation).toMatchObject({ mode: "self", amount: null });
    const far = run(
      access(door("metal"), { installation: { choice: "install", outside_dhaka: true } }),
    );
    expect(far.installation.quoted_separately).toHaveLength(1);
  });

  it("the shared rules hold: margin, changed prices, one product used twice", () => {
    expect(run(access(door("metal")), stock({ terminal: { cost: 20000 } })).status).toBe("blocked");
    const r = evaluateSecurity(
      { answers: access(door("metal")), seen_prices: { maglock: 2000 } },
      PARTS,
      context(),
    );
    expect(says(r, "price_changed")).toMatchObject([{ price_change: { from: 2000, to: 2500 } }]);
    const twice = context({
      accessories: { exit_button: "exit", power_supply: "exit", backup_battery: null },
    });
    const short = run(access(door("metal")), stock({ exit: { available: 1 } }), twice);
    expect(says(short, "stock")).toHaveLength(1);
    expect(short.status).toBe("blocked");
  });

  it("a cost never appears in an answer", () => {
    const r = run(
      access(door("glass")),
      PARTS.map((p) => ({ ...p, cost: 1 })),
    );
    expect(JSON.stringify(r)).not.toContain('"cost"');
  });
});

it("every text has a Bangla version, with Latin digits", () => {
  const texts = [
    ...Object.values(SAFETY_TEXTS),
    ...[
      run(access([...door("glass", 2), ...door("shutter")], { escape_door: true })),
      run(access(door("glass", 17))),
      run(access(door("metal")), []),
      run(access(door("metal"), { backup_power: true }), stock({ maglock: { stock: "out" } })),
    ].flatMap((r) => r.checks.map((c) => c.message)),
  ];
  for (const text of texts) {
    expect(text.bn).toMatch(/[\u0980-\u09ff]/);
    expect(text.bn).not.toMatch(/[০-৯]/);
  }
});
