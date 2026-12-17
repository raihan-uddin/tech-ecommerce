// Builder dry run on a real catalogue snapshot (#1347). Runs the shared engine
// (packages/clients/src/builder-engine.ts) over a matrix of answers and writes a results table.
//
//   node tools/builder-dry-run/run.ts --snapshot <catalogue-snapshot.json> [--after <catalogue_merged.json>]
//        [--accessories <external-ids.json>] [--client <id>] [--out <dir>]
//
// The snapshot is catalogue data only (products, builder attributes, prices, stock state): see
// tools/builder-dry-run/README.md for the read-only query. `--after` replaces the snapshot's
// attributes with those of a catalogue build (what the store holds once an import is loaded).
// `--accessories` maps balun, power_adapter_12v, cat6_per_m, coax_per_m, conduit_per_m to ERP ids
// of products to use as the shop's accessories (admin → Builder rules), plus balun_units_per_camera.
// Nothing is written to any database; no network is used.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { evaluate, options, quickQuote } from "../../packages/clients/src/builder-engine.ts";
import type { EngineContext, Part } from "../../packages/clients/src/builder-engine.ts";
import { DEFAULT_BUILDER_SETTINGS } from "../../packages/clients/src/builder.ts";
import type {
  BuildResult,
  BuilderSettings,
  CctvAnswers,
  Place,
} from "../../packages/clients/src/builder.ts";

type Row = {
  product_id: string;
  external_id: string;
  variant_id: string;
  handle: string;
  title: string;
  sku: string | null;
  thumbnail: string | null;
  brand: string | null;
  call_for_price: boolean;
  price: number | null;
  manage_inventory: boolean | null;
  inv: { req: number | null; avail: number }[];
  cats: string | null;
  attributes: Record<string, string | number | boolean | string[]>;
};

const { values } = parseArgs({
  options: {
    snapshot: { type: "string" },
    after: { type: "string" },
    accessories: { type: "string" },
    client: { type: "string", default: process.env.CLIENT },
    // Default: data/<client>/.out, which git already ignores.
    out: { type: "string" },
    label: { type: "string", default: "run" },
    // What-if: take the builder attributes off products filed under these category handles.
    "drop-categories": { type: "string" },
    // What-if ranking of the products whose missing data would change the most builds.
    rank: { type: "boolean", default: false },
  },
});
if (!values.snapshot) throw new Error("--snapshot <file> is required");
const outDir = values.out ?? `data/${values.client ?? "client"}/.out`;
const rows = JSON.parse(readFileSync(values.snapshot, "utf8")) as Row[];

// ---- attributes: live, or those of a catalogue build -------------------------------------------
const after = new Map<string, { attributes: Record<string, unknown>; flags: string[] }>();
if (values.after) {
  const merged = JSON.parse(readFileSync(values.after, "utf8")) as {
    products: { erp_id: number; attributes: Record<string, unknown>; flags: string[] }[];
  };
  for (const p of merged.products)
    after.set(String(p.erp_id), { attributes: p.attributes ?? {}, flags: p.flags ?? [] });
}

/** Units a variant can sell now, as the server reads it (null = stock not tracked). */
function available(r: Row): number | null {
  if (r.manage_inventory === false) return null;
  if (!r.inv.length) return 0;
  return Math.min(...r.inv.map((i) => Math.max(0, Math.floor(i.avail / Math.max(1, i.req ?? 1)))));
}
const IN_STOCK_MIN = 4; // shop setting stock.in_stock_min
const stockOf = (q: number | null): Part["stock"] =>
  q === null || q >= IN_STOCK_MIN ? "in" : q <= 0 ? "out" : "low";

const doubtful = new Set<string>(); // variant ids whose data needs a check
const dropCats = new Set((values["drop-categories"] ?? "").split(",").filter(Boolean));
const parts: Part[] = rows.map((r) => {
  const q = available(r);
  let a = values.after ? (after.get(r.external_id)?.attributes ?? {}) : r.attributes;
  if (dropCats.size && (r.cats ?? "").split(",").some((c) => dropCats.has(c))) a = {};
  const flags = after.get(r.external_id)?.flags ?? [];
  if (flags.some((f) => f === "attributes_need_check" || f === "research_low_confidence"))
    doubtful.add(r.variant_id);
  return {
    product_id: r.product_id,
    variant_id: r.variant_id,
    title: r.title,
    path: `/${r.handle}`,
    thumbnail: r.thumbnail,
    sku: r.sku,
    brand: r.brand,
    price: r.call_for_price || !r.price || r.price <= 0 ? null : Math.round(r.price),
    stock: stockOf(q),
    available: q,
    attributes: a as Part["attributes"],
  };
});
const byId = new Map(parts.map((p) => [p.variant_id, p]));
const byExternal = new Map(rows.map((r) => [r.external_id, r.variant_id]));

// ---- settings --------------------------------------------------------------------------------
const settings: BuilderSettings = structuredClone(DEFAULT_BUILDER_SETTINGS);
if (values.accessories) {
  const acc = JSON.parse(readFileSync(values.accessories, "utf8")) as Record<
    string,
    string | number
  >;
  for (const key of Object.keys(settings.accessories) as (keyof BuilderSettings["accessories"])[]) {
    const id = acc[key];
    settings.accessories[key] = id ? (byExternal.get(String(id)) ?? null) : null;
  }
  if (typeof acc.balun_units_per_camera === "number")
    settings.balun_units_per_camera = acc.balun_units_per_camera;
}
const ctx: EngineContext = {
  settings,
  installs: true,
  min_margin_pct: 0,
  now: "2026-12-16T00:00:00.000Z",
};

// ---- the matrix ------------------------------------------------------------------------------
const PLACES: Place[] = ["home", "shop", "office", "warehouse"];
const COUNTS = [2, 4, 8, 16, 32];
const SYSTEMS = ["analog", "ip"] as const;
const BUDGETS = [
  { id: "none", ceiling: null as number | null },
  { id: "low", ceiling: 20_000 },
  { id: "mid", ceiling: 30_000 },
]; // Quick quote Q3 ceilings (apps/storefront/src/lib/builder/state.ts)

type Case = {
  group: "matrix" | "quick" | "ready";
  name: string;
  place: Place;
  cameras: number;
  system: string;
  result: BuildResult;
  recorders: number;
  switches: number;
};

const split = (n: number) => ({ indoor: Math.floor(n / 2), outdoor: n - Math.floor(n / 2) });
const enabled = (o: { options: { disabled: boolean }[] }) =>
  o.options.filter((x) => !x.disabled).length;

/** Every case of the run over one catalogue. `withOptions` also counts the recorder / switch options. */
function runCases(catalogue: Part[], withOptions = true): Case[] {
  const out: Case[] = [];
  const offered = (answers: CctvAnswers, result: BuildResult) => {
    if (!withOptions) return { recorders: 0, switches: 0, result };
    const req = { answers };
    // The recorder / switch options of the case as the Options endpoint would list them.
    return {
      recorders: enabled(options("recorder", req, catalogue, ctx)),
      switches: enabled(options("poe_switch", req, catalogue, ctx)),
      result,
    };
  };
  for (const place of PLACES)
    for (const n of COUNTS)
      for (const system of SYSTEMS) {
        const answers: CctvAnswers = { place, cameras: split(n), system };
        const result = evaluate({ answers }, catalogue, ctx);
        out.push({
          group: "matrix",
          name: `${place} · ${n} cameras · ${system}`,
          place,
          cameras: n,
          system,
          ...offered(answers, result),
        });
      }
  // Quick quote defaults: the four ticked spots of P-00 (main gate, front door, parking outdoors,
  // living room indoors) per place.
  for (const place of PLACES) {
    const result = quickQuote({ place, indoor: 1, outdoor: 3 }, catalogue, ctx);
    out.push({
      group: "quick",
      name: `quick quote default · ${place} (1 in + 3 out)`,
      place,
      cameras: 4,
      system: result.answers.system,
      ...offered(result.answers as unknown as CctvAnswers, result),
    });
  }
  // Ready-made packages (apps/storefront/src/lib/builder/packages.ts): the hub asks the Quick quote.
  for (const [id, c] of [
    ["home", { indoor: 2, outdoor: 2 }],
    ["shop", { indoor: 3, outdoor: 1 }],
    ["office", { indoor: 6, outdoor: 2 }],
  ] as const) {
    const result = quickQuote({ place: id, ...c }, catalogue, ctx);
    out.push({
      group: "ready",
      name: `ready-made · ${id}`,
      place: id,
      cameras: c.indoor + c.outdoor,
      system: result.answers.system,
      ...offered(result.answers as unknown as CctvAnswers, result),
    });
  }
  return out;
}
const cases = runCases(parts);

// ---- what-if ranking ---------------------------------------------------------------------------
// A product that lacks a value its role needs is filled with a plausible one and the run is
// repeated: it "blocks" a build when, with the value, the build gets complete or the product
// would be chosen. The fill values are guesses for the ranking only; nothing is stored.
if (values.rank) {
  const base = cases.filter((c) => c.group !== "ready" || true);
  const baseLines = base.map((c) => new Set(c.result.lines.map((l) => l.variant_id)));
  const n = (p: Part, k: string) =>
    typeof p.attributes[k] === "number" ? (p.attributes[k] as number) : null;
  const title = (p: Part) => p.title;
  const fills: { part: Part; fill: Record<string, string | number>; missing: string[] }[] = [];
  for (const [i, r] of rows.entries()) {
    const p = parts[i]!;
    if (p.price === null) continue;
    const cats = (r.cats ?? "").split(",");
    const a = p.attributes;
    const fill: Record<string, string | number> = {};
    const missing: string[] = [];
    if (cats.some((c) => ["ip-camera", "hd-analog-camera", "ptz-camera"].includes(c))) {
      if (!a.signal) {
        fill.signal = cats.includes("hd-analog-camera") ? "hd_analog" : "ip";
        missing.push("signal");
      }
      if (n(p, "resolution_mp") === null) {
        fill.resolution_mp = 2;
        missing.push("resolution_mp");
      }
      if (!a.indoor_outdoor) {
        fill.indoor_outdoor = "both";
        missing.push("indoor_outdoor");
      }
    } else if (
      cats.some((c) => ["nvr", "dvr-xvr"].includes(c)) &&
      /channel|\bch\b/i.test(title(p)) === true
    ) {
      if (!a.signal) {
        fill.signal = cats.includes("nvr") ? "ip" : "hd_analog";
        missing.push("signal");
      }
      if (n(p, "channels") === null) {
        const m = /(\d+)[- ]?(?:channel|ch)\b/i.exec(title(p));
        if (m) {
          fill.channels = Number(m[1]);
          missing.push("channels");
        }
      }
      if (n(p, "hdd_bays") === null) {
        fill.hdd_bays = 1;
        missing.push("hdd_bays");
      }
      if (n(p, "max_hdd_tb") === null) {
        fill.max_hdd_tb = 8;
        missing.push("max_hdd_tb");
      }
    } else if (cats.includes("poe-switch")) {
      if (n(p, "poe_ports") === null) {
        const m = /(\d+)[- ]?port/i.exec(title(p));
        if (m) {
          fill.poe_ports = Number(m[1]);
          missing.push("poe_ports");
        }
      }
      if (n(p, "poe_budget_w") === null) {
        fill.poe_budget_w = (n(p, "poe_ports") ?? Number(fill.poe_ports ?? 0)) * 15;
        missing.push("poe_budget_w");
      }
    }
    if (missing.length && Object.keys(fill).length) fills.push({ part: p, fill, missing });
  }
  const ranked: {
    title: string;
    missing: string[];
    cases: number;
    completes: number;
    price: number;
  }[] = [];
  for (const f of fills) {
    const trial = parts.map((p) =>
      p === f.part ? { ...p, attributes: { ...p.attributes, ...f.fill } } : p,
    );
    const res = runCases(trial, false);
    let changed = 0,
      completes = 0;
    res.forEach((c, i) => {
      const b = base[i]!;
      const gained =
        c.result.lines.some((l) => l.variant_id === f.part.variant_id) &&
        !baseLines[i]!.has(f.part.variant_id);
      const better = b.result.status !== "ok" && c.result.status === "ok";
      if (gained || better) changed++;
      if (better) completes++;
    });
    if (changed)
      ranked.push({
        title: f.part.title,
        missing: f.missing,
        cases: changed,
        completes,
        price: f.part.price ?? 0,
      });
  }
  ranked.sort((x, y) => y.completes - x.completes || y.cases - x.cases || x.price - y.price);
  const lines = [
    "| Product | Missing | Builds it would join | Builds it would complete | Price |",
    "|---|---|---|---|---|",
    ...ranked
      .slice(0, 40)
      .map(
        (r) =>
          `| ${r.title} | ${r.missing.join(", ")} | ${r.cases} | ${r.completes} | ${r.price} |`,
      ),
  ];
  const byKey = new Map<string, number>();
  for (const f of fills) for (const k of f.missing) byKey.set(k, (byKey.get(k) ?? 0) + 1);
  writeFileSync(
    join(outDir, `${values.label}-rank.md`),
    `Of ${base.length} cases. Products that lack data: ${[...byKey].map(([k, v]) => `${k} ${v}`).join(", ")}\n\n${lines.join("\n")}\n`,
  );
}

// ---- report ----------------------------------------------------------------------------------
const budgetOf = (total: number) =>
  BUDGETS.map((b) => (b.ceiling === null || total <= b.ceiling ? "within" : "over"));
const stats = (g: Case[]) => {
  const c = { ok: 0, blocked: 0, incomplete: 0 };
  for (const x of g) c[x.result.status]++;
  return c;
};
const reasons = new Map<string, number>();
const missingKeys = new Map<string, number>();
const noteMissing = (x: Case) => {
  for (const ch of x.result.checks) {
    if (ch.id === "missing_part")
      for (const m of ch.missing_data ?? [])
        missingKeys.set(m.key, Math.max(missingKeys.get(m.key) ?? 0, m.products));
  }
};
const anomalies: string[] = [];
const doubtfulParts = new Map<string, number>();
const chosen = new Map<string, number>();
for (const x of cases) {
  noteMissing(x);
  if (x.result.status !== "ok") {
    const why = x.result.checks
      .filter((c) => c.level !== "ok")
      .map((c) => `${c.id}: ${c.message.en}`)
      .join(" | ");
    reasons.set(why || "(no reason)", (reasons.get(why || "(no reason)") ?? 0) + 1);
  }
  const t = x.result.totals;
  const sum = x.result.lines.reduce((n, l) => n + l.total, 0);
  if (sum !== t.items) anomalies.push(`${x.name}: items ${t.items} != lines ${sum}`);
  if (t.total !== t.items + (t.installation ?? 0)) anomalies.push(`${x.name}: total mismatch`);
  const per = x.result.status === "ok" ? t.items / x.cameras : 0;
  if (x.result.status === "ok" && (per < 1500 || per > 40_000))
    anomalies.push(`${x.name}: ৳${Math.round(per)} per camera (items ৳${t.items})`);
  for (const l of x.result.lines) {
    if (l.quantity > 200 && l.role !== "cable")
      anomalies.push(`${x.name}: ${l.role} quantity ${l.quantity}`);
    const p = byId.get(l.variant_id);
    if (p && p.stock === "out") anomalies.push(`${x.name}: out of stock part ${l.title}`);
    if (doubtful.has(l.variant_id))
      doubtfulParts.set(l.title, (doubtfulParts.get(l.title) ?? 0) + 1);
    if (x.result.status === "ok") chosen.set(l.title, (chosen.get(l.title) ?? 0) + 1);
  }
}
mkdirSync(outDir, { recursive: true });
const slim = cases.map((x) => ({
  group: x.group,
  name: x.name,
  place: x.place,
  cameras: x.cameras,
  system: x.system,
  status: x.result.status,
  recorders_offered: x.recorders,
  switches_offered: x.switches,
  items: x.result.totals.items,
  installation: x.result.totals.installation,
  total: x.result.totals.total,
  budget: budgetOf(x.result.totals.total),
  checks: x.result.checks.filter((c) => c.level !== "ok").map((c) => `${c.level}:${c.id}`),
  messages: x.result.checks.filter((c) => c.level !== "ok").map((c) => c.message.en),
  lines: x.result.lines.map((l) => `${l.role} x${l.quantity} ${l.title} @${l.unit_price}`),
  missing_data: x.result.checks.flatMap((c) => c.missing_data ?? []),
}));
writeFileSync(join(outDir, `${values.label}-cases.json`), JSON.stringify(slim, null, 1));
const out: string[] = [];
const m = cases.filter((c) => c.group === "matrix");
const s = stats(m);
out.push(
  `## ${values.label}`,
  "",
  `Parts: ${parts.length}; cameras ${parts.filter((p) => p.attributes.signal && !p.attributes.channels && p.attributes.resolution_mp).length}, recorders ${parts.filter((p) => Number(p.attributes.channels) > 0 && Number(p.attributes.hdd_bays) > 0 && Number(p.attributes.max_hdd_tb) > 0 && p.attributes.signal).length}, disks ${parts.filter((p) => Number(p.attributes.storage_tb) > 0 && !p.attributes.channels).length}, PoE switches ${parts.filter((p) => Number(p.attributes.poe_ports) > 0 && Number(p.attributes.poe_budget_w) > 0 && !p.attributes.channels).length}`,
  "",
);
out.push(
  `Matrix (${m.length} builds): ok ${s.ok} (${Math.round((100 * s.ok) / m.length)}%), blocked ${s.blocked}, incomplete ${s.incomplete}`,
  "",
);
out.push(
  "| Place | Cameras | Signal | Status | Recorders offered | Switches offered | Items | Total | Within 20k / 30k | Not ok because |",
  "|---|---|---|---|---|---|---|---|---|---|",
);
for (const x of m) {
  const r = x.result;
  const why =
    r.status === "ok"
      ? ""
      : r.checks
          .filter((c) => c.level !== "ok")
          .map((c) => c.id)
          .join(", ");
  const b = budgetOf(r.totals.total);
  out.push(
    `| ${x.place} | ${x.cameras} | ${x.system} | ${r.status} | ${x.recorders} | ${x.switches} | ${r.totals.items} | ${r.totals.total} | ${b[1]} / ${b[2]} | ${why} |`,
  );
}
out.push(
  "",
  "| Case | Status | Items | Total | Lines | Not ok because |",
  "|---|---|---|---|---|---|",
);
for (const x of cases.filter((c) => c.group !== "matrix")) {
  const r = x.result;
  out.push(
    `| ${x.name} | ${r.status} | ${r.totals.items} | ${r.totals.total} | ${r.lines.map((l) => `${l.role}`).join("+")} | ${r.checks
      .filter((c) => c.level !== "ok")
      .map((c) => c.id)
      .join(", ")} |`,
  );
}
out.push(
  "",
  "Reasons a build was not ok:",
  ...[...reasons].sort((a, b) => b[1] - a[1]).map(([k, v]) => `- ${v}× ${k}`),
);
out.push(
  "",
  "Missing data that hid products (most, key → products):",
  ...[...missingKeys].sort((a, b) => b[1] - a[1]).map(([k, v]) => `- ${k}: ${v}`),
);
out.push(
  "",
  "Anomalies:",
  ...(anomalies.length ? anomalies.slice(0, 40).map((a) => `- ${a}`) : ["- none"]),
);
out.push(
  "",
  "Parts chosen with data that needs a check:",
  ...(doubtfulParts.size
    ? [...doubtfulParts]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 25)
        .map(([k, v]) => `- ${v}× ${k}`)
    : ["- none"]),
);
out.push(
  "",
  "Most chosen parts in ok builds:",
  ...[...chosen]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 25)
    .map(([k, v]) => `- ${v}× ${k}`),
);

// ---- Wi-Fi / 4G cameras (#1350) ----------------------------------------------------------------
// No auto-built package may hold one; and each one, chosen for a 2-camera IP package, must take no
// PoE port or budget and no cable, and get a 12 V adapter unless its power says otherwise.
const wirelessCams = parts.filter(
  (p) =>
    p.attributes.signal === "ip" &&
    !p.attributes.channels &&
    p.attributes.resolution_mp !== undefined &&
    (p.attributes.connection === "wifi" || p.attributes.connection === "4g"),
);
const wirelessIds = new Set(wirelessCams.map((p) => p.variant_id));
const autoWithWireless = cases.filter((c) =>
  c.result.lines.some((l) => l.role === "camera" && wirelessIds.has(l.variant_id)),
).length;
const onPoe: string[] = [];
let adapters = 0;
let checked = 0;
for (const cam of wirelessCams) {
  if (cam.price === null || cam.stock === "out") continue;
  const r = evaluate(
    {
      answers: { place: "home", cameras: { indoor: 2, outdoor: 0 }, system: "ip" },
      picks: { cameras: [{ variant_id: cam.variant_id, quantity: 2 }] },
    },
    parts,
    ctx,
  );
  checked++;
  const poe = r.lines.some((l) => l.role === "poe_switch");
  const poeCheck = r.checks.some((c) => c.id === "poe_ports" || c.id === "poe_budget");
  const cable = r.lines.some((l) => l.role === "cable");
  if (poe || poeCheck || cable) onPoe.push(`${cam.title} (${cam.attributes.connection})`);
  if (r.lines.some((l) => l.role === "power_adapter")) adapters++;
}
out.push(
  "",
  `Wi-Fi / 4G cameras (#1350): ${wirelessCams.length} in the catalogue; auto-built packages holding one: ${autoWithWireless}; chosen in a 2-camera IP package (${checked} sellable): on a PoE switch, PoE check or cable run: ${onPoe.length}; with a 12 V adapter line: ${adapters}.`,
  ...onPoe.slice(0, 20).map((t) => `- on PoE / cable: ${t}`),
);
writeFileSync(join(outDir, `${values.label}.md`), out.join("\n") + "\n");
console.log(out.slice(0, 4).join("\n"));
