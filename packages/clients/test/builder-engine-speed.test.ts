import { describe, expect, it } from "vitest";
import { DEFAULT_BUILDER_SETTINGS } from "../src/builder.ts";
import {
  evaluate,
  options,
  quickQuote,
  type EngineContext,
  type Part,
} from "../src/builder-engine.ts";

// The engine runs inside the backend's request loop, so a run must stay short (issue 1582: a slow
// builder call held up every other request). A catalogue of production size: about 1,200 parts.
// The limit is generous (a run takes 1–3 ms on a developer machine); it catches a return to
// hundreds of milliseconds, not a small slowdown.

const LIMIT_MS = 100;

function catalogue(size: number): Part[] {
  let seed = 42;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const pick = <T>(of: T[]) => of[Math.floor(rnd() * of.length)]!;
  const part = (id: string, price: number, attributes: Part["attributes"]): Part => ({
    product_id: `prod_${id}`,
    variant_id: `var_${id}`,
    title: `Part ${id}`,
    path: `/${id}`,
    thumbnail: null,
    sku: id,
    brand: pick(["Dahua", "Hikvision", "Uniview", "TP-Link"]),
    price,
    stock: rnd() < 0.15 ? "out" : "in",
    available: rnd() < 0.3 ? null : Math.floor(rnd() * 60),
    attributes,
    cost: Math.round(price * 0.8),
    units_sold: Math.floor(rnd() * 40),
  });
  const parts = Array.from({ length: size }, (_, i) => {
    const share = i / size;
    const price = 1200 + Math.floor(rnd() * 9000);
    if (share < 0.55) {
      return part(`${i}`, price, {
        signal: pick(["hd_analog", "ip"]),
        resolution_mp: pick([2, 4, 5, 8]),
        indoor_outdoor: pick(["indoor", "outdoor", "both"]),
      });
    }
    if (share < 0.75) {
      return part(`${i}`, price * 3, {
        signal: pick(["hd_analog", "ip", "hybrid"]),
        channels: pick([4, 8, 16, 32, 64]),
        hdd_bays: pick([1, 2, 4]),
        max_hdd_tb: pick([6, 10, 16]),
      });
    }
    if (share < 0.85) return part(`${i}`, price * 2, { storage_tb: pick([1, 2, 4, 8, 12]) });
    const ports = pick([4, 8, 16, 24]);
    return part(`${i}`, price * 2, { poe_ports: ports, poe_budget_w: ports * 15 });
  });
  for (const id of ["balun", "adapter", "cat6", "coax", "conduit"]) parts.push(part(id, 50, {}));
  return parts;
}

const CATALOGUE = catalogue(1200);
const ctx: EngineContext = {
  settings: {
    ...DEFAULT_BUILDER_SETTINGS,
    accessories: {
      balun: "var_balun",
      power_adapter_12v: "var_adapter",
      cat6_per_m: "var_cat6",
      coax_per_m: "var_coax",
      conduit_per_m: "var_conduit",
      rack: null,
      monitor: null,
    },
  },
  installs: true,
  min_margin_pct: 8,
  now: "2026-12-24T10:00:00.000Z",
};

/** The fastest of five runs after a warm-up: a busy test machine does not fail it. */
function fastest(run: () => unknown) {
  run();
  let best = Infinity;
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    run();
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

describe("engine speed on a catalogue of 1,200 parts (issue 1582)", () => {
  const answers = { place: "office" as const, cameras: { indoor: 6, outdoor: 2 } };

  it("the catalogue builds packages (the timings below measure real work)", () => {
    expect(quickQuote({ place: "home", indoor: 2, outdoor: 2 }, CATALOGUE, ctx).status).toBe("ok");
    expect(evaluate({ answers }, CATALOGUE, ctx).lines.length).toBeGreaterThan(2);
  });

  it("a Quick quote", () => {
    const run = () => quickQuote({ place: "home", indoor: 2, outdoor: 2 }, CATALOGUE, ctx);
    expect(fastest(run)).toBeLessThan(LIMIT_MS);
  });

  it("a build or check", () => {
    expect(fastest(() => evaluate({ answers }, CATALOGUE, ctx))).toBeLessThan(LIMIT_MS);
  });

  it("the options of a step", () => {
    expect(fastest(() => options("cameras", { answers }, CATALOGUE, ctx))).toBeLessThan(LIMIT_MS);
  });
});
