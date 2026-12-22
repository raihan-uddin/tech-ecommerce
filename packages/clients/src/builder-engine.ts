import type {
  Addon,
  AddonOffer,
  BuildResult,
  BuilderSettings,
  CameraPick,
  CctvAnswers,
  Check,
  CheckId,
  DiskOption,
  EvaluateRequest,
  Fix,
  Installation,
  L10n,
  Line,
  LineRole,
  Mount,
  Option,
  OptionBadge,
  OptionMount,
  OptionStep,
  OptionsResult,
  Priority,
  Picks,
  QuickQuoteRequest,
  StorageEstimate,
  Swap,
  SystemType,
} from "./builder.ts";

/**
 * The CCTV Package Builder engine (issues 551, 554, 557, 560; docs/package-builder-spec.md §2).
 * Pure: the backend passes today's catalogue (`Part[]`, prices and stock read on the server),
 * the shop's `builder` settings and whether the shop installs. Client-agnostic: a part's role
 * and every rule come from its builder attributes only, never from names or categories.
 *
 * A part is offered only when it has a price, is in stock in the quantity needed, and has every
 * value its rules need. Nothing is guessed: a recorder without `max_hdd_tb` is not offered,
 * because the disk rule could not be checked.
 */

/** "N sold" (#1439, owner 19 Dec 2026): the window counted, in days before now. */
export const UNITS_SOLD_WINDOW_DAYS = 90;
/** "N sold" is hidden below this many units (never shown for 0). */
export const UNITS_SOLD_MIN = 10;

/** A product variant as the engine sees it. */
export interface Part {
  product_id: string;
  variant_id: string;
  title: string;
  /** Locale-free product path "/{handle}". */
  path: string;
  thumbnail: string | null;
  sku: string | null;
  brand: string | null;
  /** Today's price, whole taka; null = call for price (never offered). */
  price: number | null;
  stock: "in" | "low" | "out";
  /** Units that can be sold now; null = unknown (then only `stock` counts). */
  available: number | null;
  /** Builder attributes by key (`signal`, `channels`, `storage_tb` …). */
  attributes: Record<string, string | number | boolean | string[] | undefined>;
  /** Cost price, whole taka (server only: never in an answer); null/absent = unknown. */
  cost?: number | null;
  /**
   * Units sold in the last `UNITS_SOLD_WINDOW_DAYS` days (#1439); null/absent = unknown. Only
   * shown from `UNITS_SOLD_MIN` up (`Option.units_sold`).
   */
  units_sold?: number | null;
  /**
   * Quantity prices (issue 1510): the unit price the cart charges from `min_quantity` up (Medusa's
   * `min_quantity` tier prices), ascending, each from 2 up. Absent or empty = `price` at any
   * quantity.
   */
  tiers?: { min_quantity: number; amount: number }[] | null;
}

/** The unit price the cart charges for `quantity` of a part (its tier, else `price`). */
export const unitPrice = (p: Part, quantity: number): number =>
  [...(p.tiers ?? [])].reverse().find((t) => quantity >= t.min_quantity)?.amount ?? p.price!;

/** What `quantity` of a part costs at the cart's price for that quantity. */
const costOf = (p: Part, quantity: number) => unitPrice(p, quantity) * quantity;

export interface EngineContext {
  settings: BuilderSettings;
  /** `features.installation`: the shop installs. */
  installs: boolean;
  /** `pricing.min_margin_pct`: the least margin a package may have over cost (0 = at cost). */
  min_margin_pct: number;
  /** When prices were read (ISO). */
  now: string;
}

// ---------------------------------------------------------------------------------------------
// Roles from attributes
// ---------------------------------------------------------------------------------------------

const num = (p: Part, key: string): number | null => {
  const v = p.attributes[key];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};
const str = (p: Part, key: string): string | null => {
  const v = p.attributes[key];
  return typeof v === "string" && v ? v : null;
};

type Signal = "hd_analog" | "ip" | "hybrid";
const signalOf = (p: Part): Signal | null => {
  const s = str(p, "signal");
  return s === "hd_analog" || s === "ip" || s === "hybrid" ? s : null;
};

/**
 * How an IP camera connects (#1350): `connection` from the data; an IP camera without one is a
 * PoE camera (cabled), as every IP camera was before. Analog cameras have none (coax or Cat6).
 */
type Connection = "poe" | "wifi" | "4g";
const connectionOf = (p: Part): Connection | null => {
  if (signalOf(p) !== "ip") return null;
  const c = str(p, "connection");
  return c === "wifi" || c === "4g" ? c : "poe";
};
/** A Wi-Fi or 4G camera: no PoE port or budget, no cable run, its own 12 V adapter. */
const wireless = (p: Part) => {
  const c = connectionOf(p);
  return c === "wifi" || c === "4g";
};
/** A 4G camera records to its own card or the cloud: no recorder channel, no recorder disk. */
const cellular = (p: Part) => connectionOf(p) === "4g";
/**
 * Takes a 12 V adapter: `power` lists `12v`, or the data says nothing. Solar, battery, USB 5 V,
 * AC or PoE alone: no adapter. The store holds a list; a catalogue build a "solar/battery" text.
 */
const takes12v = (p: Part) => {
  const raw = p.attributes.power;
  const power = (Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[/,+]/) : [])
    .map((v) => String(v).trim().toLowerCase())
    .filter(Boolean);
  return power.length === 0 || power.includes("12v");
};

/** A camera: a signal and a resolution, no channels. */
export const isCamera = (p: Part) =>
  signalOf(p) !== null &&
  signalOf(p) !== "hybrid" &&
  num(p, "resolution_mp") !== null &&
  num(p, "channels") === null;

/** A recorder with everything the rules need: signal, channels, bays and the largest disk. */
export const isRecorder = (p: Part) =>
  signalOf(p) !== null &&
  (num(p, "channels") ?? 0) > 0 &&
  (num(p, "hdd_bays") ?? 0) > 0 &&
  (num(p, "max_hdd_tb") ?? 0) > 0;

export const isDisk = (p: Part) => (num(p, "storage_tb") ?? 0) > 0 && num(p, "channels") === null;

/** A disk the maker sells for recorders (`hdd_surveillance`); unknown (no value) is not claimed. */
export const isSurveillance = (p: Part) => p.attributes.hdd_surveillance === true;

/** Below this a "disk" is a memory card (microSD), not a recorder's hard disk. */
const CARD_TB = 0.5;

/**
 * Not for a recorder: a memory card, or a disk staff marked as not made for 24/7 recording
 * (`hdd_surveillance: false`, a desktop disk). The shop sells recorder disks, so a disk with no
 * value counts as one: it is only not *badged* as surveillance (isSurveillance).
 */
const notForRecorders = (p: Part) =>
  p.attributes.hdd_surveillance === false || num(p, "storage_tb")! < CARD_TB;

/** The recorder disks of a list when there is at least one, else the list as it is. */
const surveillanceOnly = (disks: Part[]): Part[] => {
  const rated = disks.filter((p) => !notForRecorders(p));
  return rated.length ? rated : disks;
};

/** A PoE switch: PoE ports and a power budget, no channels. */
export const isPoeSwitch = (p: Part) =>
  (num(p, "poe_ports") ?? 0) > 0 &&
  (num(p, "poe_budget_w") ?? 0) > 0 &&
  num(p, "channels") === null;

const sellable = (p: Part, quantity: number) =>
  p.price !== null && p.stock !== "out" && (p.available === null || p.available >= quantity);

/**
 * Why `quantity` of a part cannot be sold. Exact counts only when 1–3 are left (spec §3,
 * "Only N left"); otherwise no count is shown.
 */
const notEnough = (p: Part, quantity: number): L10n =>
  p.stock === "out" || p.available === 0
    ? { en: "Out of stock", bn: "স্টকে নেই" }
    : p.available !== null && p.available >= 1 && p.available <= 3
      ? { en: `Only ${p.available} left`, bn: `মাত্র ${p.available}টি বাকি` }
      : { en: `Not enough in stock for ${quantity}`, bn: `${quantity}টির জন্য যথেষ্ট স্টক নেই` };

/** "X (Only 2 left): replaced by Y." — why the engine swapped a part. */
const swapReason = (from: Part, quantity: number, to: Part): L10n => {
  const why = notEnough(from, quantity);
  return {
    en: `${from.title} (${why.en}): replaced by ${to.title}.`,
    bn: `${from.title} (${why.bn}): এর বদলে ${to.title}।`,
  };
};

/**
 * Where a camera may go. Indoors: any camera not made for outdoors only (#1377: most cameras
 * have no mount data, so the engine used to pick the one tagged indoor model, a 1MP, over
 * cheaper 2MP ones). Outdoors needs data: tagged outdoor/both, or untagged with a weatherproof
 * rating (IP66 or better).
 */
/** An IP66 or better rating anywhere in the value ("IP67", "IP 66", "IP65/IP66"). */
const WEATHERPROOF = /IP\s?6[6-9]/i;

const mountOk = (p: Part, mount: "indoor" | "outdoor") => {
  const where = str(p, "indoor_outdoor");
  if (mount === "indoor") return where !== "outdoor";
  if (where !== null) return where === "outdoor" || where === "both";
  return WEATHERPROOF.test(str(p, "ip_rating") ?? "");
};

// ---------------------------------------------------------------------------------------------
// Texts (EN + বাংলা)
// ---------------------------------------------------------------------------------------------

const t = (en: string, bn: string): L10n => ({ en, bn });
const taka = (n: number) => `৳${Math.abs(n).toLocaleString("en-US")}`;
const signed = (n: number) => `${n >= 0 ? "+" : "−"}${taka(n)}`;

// ---------------------------------------------------------------------------------------------
// Settings maths
// ---------------------------------------------------------------------------------------------

/** GB per day for a stream of `mbps`, 24/7: Mbps × 86,400 s ÷ 8 bits ÷ 1,000 MB. */
export const gbPerDay = (mbps: number) => (mbps * 86_400) / 8 / 1_000;

/**
 * A camera's bitrate: its own `bitrate_mbps_est`, else the settings' value for its resolution,
 * else the next larger resolution in the table (an estimate errs on the short side).
 */
export function cameraMbps(camera: Part, settings: BuilderSettings): number | null {
  const own = num(camera, "bitrate_mbps_est");
  if (own !== null && own > 0) return own;
  const mp = num(camera, "resolution_mp");
  if (mp === null) return null;
  const exact = settings.bitrate_mbps[String(mp)];
  if (typeof exact === "number" && exact > 0) return exact;
  const larger = Object.entries(settings.bitrate_mbps)
    .map(([k, v]) => [Number(k), v] as const)
    .filter(([k, v]) => k >= mp && v > 0)
    .sort((a, b) => a[0] - b[0])[0];
  return larger ? larger[1] : null;
}

/** Whole days a disk of `tb` lasts at `gbDay`, 24/7 (decimal TB, as disks are sold). */
export const daysOn = (tb: number, gbDay: number) =>
  gbDay > 0 ? Math.floor((tb * 1_000) / gbDay) : 0;

/** PoE power needed: cameras × W per camera + spare %. */
export const poeNeedW = (cameras: number, settings: BuilderSettings) =>
  Math.ceil(cameras * settings.poe_watts_per_camera * (1 + settings.poe_spare_percent / 100));

/** Cameras a PoE budget of `w` watts powers, with the spare: the most n with poeNeedW(n) ≤ w. */
export function camerasOnBudget(w: number, settings: BuilderSettings): number {
  let n = Math.floor(w / (settings.poe_watts_per_camera * (1 + settings.poe_spare_percent / 100)));
  while (poeNeedW(n + 1, settings) <= w) n++;
  while (n > 0 && poeNeedW(n, settings) > w) n--;
  return n;
}

/** Most PoE switches the engine combines in one package (issue 1353); more is an engineer's job. */
export const MAX_POE_SWITCHES = 4;

/**
 * A second uplink port to chain the next switch on (issue 1518): `uplink_ports` of 2 or more.
 * Unknown (no value) is never counted on.
 */
const chainsOnUplink = (p: Part) => (num(p, "uplink_ports") ?? 1) >= 2;

/**
 * PoE ports free for cameras on `units` of switch `p` (issue 1353). The first switch's uplink goes
 * to the recorder; each further switch's uplink goes to a second uplink port of the switch before
 * it (issue 1518) or, when it has none (or the data does not say), takes one of its PoE ports.
 */
const switchPorts = (p: Part, units: number) =>
  units * num(p, "poe_ports")! - (chainsOnUplink(p) ? 0 : units - 1);

/** Stream estimate for a camera whose bitrate is unknown (no value, no settings row), Mbps. */
export const DEFAULT_STREAM_MBPS = 4;

/**
 * Video Mbps of the cabled IP cameras of these lines: each camera's bitrate (its own
 * `bitrate_mbps_est`, else the settings' H.265 table for its resolution), else
 * DEFAULT_STREAM_MBPS.
 */
function streamMbps(lines: Line[], byVariant: Map<string, Part>, settings: BuilderSettings) {
  return lines
    .filter((l) => connectionOf(byVariant.get(l.variant_id)!) === "poe")
    .reduce(
      (n, l) =>
        n +
        (cameraMbps(byVariant.get(l.variant_id)!, settings) ?? DEFAULT_STREAM_MBPS) * l.quantity,
      0,
    );
}

/** The most of a switch's uplink speed the cameras' video may use (issue 1518). */
export const UPLINK_MAX_SHARE = 0.7;

/** The switch's uplink would carry more than UPLINK_MAX_SHARE of its known speed. Unknown: no. */
const slowUplink = (p: Part, mbps: number) => {
  const speed = num(p, "uplink_speed_mbps");
  return speed !== null && speed > 0 && mbps > speed * UPLINK_MAX_SHARE;
};

/**
 * Units of switch `p` that power `cameras` cameras (ports and each switch's budget), or null when
 * more than MAX_POE_SWITCHES would be needed. Ports per switch differ by at most one, so ports
 * and budget can be checked apart.
 */
export function switchUnits(p: Part, cameras: number, settings: BuilderSettings): number | null {
  const each = camerasOnBudget(num(p, "poe_budget_w")!, settings);
  for (let n = 1; n <= MAX_POE_SWITCHES; n++) {
    if (switchPorts(p, n) >= cameras && n * each >= cameras) return n;
  }
  return null;
}

/**
 * How the PoE is planned for `ip` cabled IP cameras. `best`: the cheapest in-stock switch that
 * powers them all alone (as before issue 1353). Without one (`multi`), the recorder's own PoE
 * ports take the cameras they can (`nvr`), and `combo` is the cheapest in-stock set of one switch
 * model for the `rest`.
 */
function poePlan(
  catalogue: Part[],
  ip: number,
  recorder: Part | null,
  settings: BuilderSettings,
  mbps: number,
) {
  const need = poeNeedW(ip, settings);
  const fits = (p: Part) => num(p, "poe_ports")! >= ip && num(p, "poe_budget_w")! >= need;
  const fitting = catalogue.filter((p) => isPoeSwitch(p) && fits(p) && sellable(p, 1));
  // Issue 1518: a switch whose uplink would be too slow for the video only when no other fits.
  const best = cheapest(fitting.filter((p) => !slowUplink(p, mbps))) ?? cheapest(fitting);
  const multi = !best;
  const nvr =
    multi && recorder && (num(recorder, "poe_ports") ?? 0) > 0
      ? Math.min(
          ip,
          num(recorder, "poe_ports")!,
          camerasOnBudget(num(recorder, "poe_budget_w") ?? 0, settings),
        )
      : 0;
  const rest = ip - nvr;
  // The first switch's uplink carries the video of every camera on the switches.
  const restMbps = ip ? (mbps * rest) / ip : 0;
  type Combo = { part: Part; units: number };
  const better = (a: Combo, b: Combo | null) => {
    if (!b) return true;
    const cost = costOf(a.part, a.units);
    const was = costOf(b.part, b.units);
    return (
      cost < was ||
      (cost === was &&
        (a.units < b.units ||
          (a.units === b.units && a.part.title.localeCompare(b.part.title) < 0)))
    );
  };
  let combo: Combo | null = null;
  let fast: Combo | null = null;
  if (multi) {
    for (const p of catalogue) {
      if (!isPoeSwitch(p) || p.price === null) continue;
      const units = switchUnits(p, rest, settings);
      if (units === null || !sellable(p, units)) continue;
      const c = { part: p, units };
      if (better(c, combo)) combo = c;
      if (!slowUplink(p, restMbps) && better(c, fast)) fast = c;
    }
  }
  return { need, best, multi, nvr, rest, combo: fast ?? combo, mbps, restMbps };
}

/** The installation price for a package worth `items`: the first band it fits, else a survey. */
export function installBand(items: number, settings: BuilderSettings): number | null {
  const band = [...settings.installation.bands]
    .sort((a, b) => a.up_to - b.up_to)
    .find((b) => items <= b.up_to);
  return band ? band.price : null;
}

// ---------------------------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------------------------

type Resolved = BuildResult["answers"];

function resolveAnswers(a: CctvAnswers, settings: BuilderSettings, installs: boolean): Resolved {
  const indoor = Math.max(0, Math.floor(a.cameras.indoor || 0));
  const outdoor = Math.max(0, Math.floor(a.cameras.outdoor || 0));
  return {
    place: a.place,
    cameras: { indoor, outdoor },
    system: a.system ?? "analog",
    resolution_mp: a.resolution_mp ?? null,
    recording: a.recording ?? "continuous",
    target_days: a.target_days ?? settings.target_days,
    analog_cable: a.analog_cable ?? "cat6",
    cable_m_per_camera: a.cable_m_per_camera ?? settings.cable_m[a.place] ?? 30,
    installation: a.installation ?? { choice: installs ? "install" : "self" },
    has_recorder: a.has_recorder ?? false,
    recorder_channels: a.recorder_channels ?? null,
    colour_at_night: a.colour_at_night ?? false,
    audio: a.audio ?? false,
    priorities: a.priorities?.length ? [...new Set(a.priorities)] : ["budget"],
    addons: a.addons?.length ? [...new Set(a.addons)] : [],
  };
}

/**
 * Orders parts that all fit by the customer's priorities, most important first: `budget` =
 * cheaper first, `quality` = higher resolution first. The price, then the title, settle the rest.
 */
function byPriorities(priorities: Priority[]) {
  return (a: Part, b: Part) => {
    for (const p of priorities) {
      const d =
        p === "budget"
          ? a.price! - b.price!
          : p === "quality"
            ? (num(b, "resolution_mp") ?? 0) - (num(a, "resolution_mp") ?? 0)
            : 0;
      if (d) return d;
    }
    return a.price! - b.price! || a.title.localeCompare(b.title);
  };
}

/** Camera wishes met from attributes only; a camera without the value is not chosen for it. */
const WISHES = [
  { answer: "colour_at_night", key: "night_colour" },
  { answer: "audio", key: "audio" },
] as const;

const wishesOk = (p: Part, a: Resolved) =>
  WISHES.every((w) => !a[w.answer] || p.attributes[w.key] === true);

const cheapest = (parts: Part[]) =>
  [...parts].sort((a, b) => a.price! - b.price! || a.title.localeCompare(b.title))[0] ?? null;

const lineOf = (
  part: Part,
  role: LineRole,
  quantity: number,
  auto: boolean,
  reason?: L10n,
): Line => ({
  role,
  product_id: part.product_id,
  variant_id: part.variant_id,
  title: part.title,
  path: part.path,
  thumbnail: part.thumbnail,
  sku: part.sku,
  quantity,
  unit_price: unitPrice(part, quantity),
  total: costOf(part, quantity),
  auto,
  ...(reason ? { reason } : {}),
});

interface State {
  ctx: EngineContext;
  byVariant: Map<string, Part>;
  catalogue: Part[];
  lines: Line[];
  checks: Check[];
  swaps: Swap[];
  missing: boolean;
}

const check = (
  s: State,
  id: CheckId,
  level: Check["level"],
  message: L10n,
  fix?: Fix,
  extra?: Pick<Check, "missing_data" | "price_change">,
) => {
  s.checks.push({ id, level, message, ...(fix ? { fix } : {}), ...extra });
  if (id === "missing_part" && level === "block") s.missing = true;
};

/** Builder values a role needs, and how a product that is probably of that role looks. */
const NEEDS: Record<
  "camera" | "recorder" | "disk" | "poe_switch",
  { keys: string[]; like: (p: Part) => boolean }
> = {
  camera: {
    // Mount data is asked only for outdoor cameras (placeCameras adds that gap, #1377).
    keys: ["signal", "resolution_mp"],
    like: (p) =>
      num(p, "channels") === null &&
      (str(p, "signal") !== null || num(p, "resolution_mp") !== null),
  },
  recorder: {
    keys: ["signal", "channels", "hdd_bays", "max_hdd_tb"],
    like: (p) => num(p, "channels") !== null,
  },
  disk: { keys: ["storage_tb"], like: (p) => num(p, "storage_tb") !== null },
  poe_switch: {
    keys: ["poe_ports", "poe_budget_w"],
    like: (p) => num(p, "poe_ports") !== null && num(p, "channels") === null,
  },
};

/** How many likely products of `role` lack each value the rules need (data gaps). */
function dataGaps(
  s: State,
  role: keyof typeof NEEDS,
): { missing_data: { key: string; products: number }[] } {
  const { keys, like } = NEEDS[role];
  const products = new Map<string, Part>();
  for (const p of s.catalogue) if (like(p)) products.set(p.product_id, p);
  const gaps = keys
    .map((key) => ({
      key,
      products: [...products.values()].filter((p) => p.attributes[key] === undefined).length,
    }))
    .filter((g) => g.products > 0);
  return {
    missing_data: gaps.length ? gaps : products.size ? [] : [{ key: keys[0]!, products: 0 }],
  };
}

/** "(data missing: 12 products without max_hdd_tb)" for a message, or "". */
const gapText = (g: { missing_data: { key: string; products: number }[] }) => {
  const parts = g.missing_data.map((m) =>
    m.products ? `${m.products} without ${m.key}` : `no product has ${m.key}`,
  );
  return parts.length ? ` (data missing: ${parts.join(", ")})` : "";
};

const swapOf = (role: LineRole, from: Part, to: Part, reason: L10n): Swap => ({
  role,
  from: { variant_id: from.variant_id, title: from.title, price: from.price },
  to: { variant_id: to.variant_id, title: to.title, price: to.price! },
  reason,
});

/** The signal a recorder needs for these cameras. */
function recorderSignals(kinds: Set<Signal>): Signal[] {
  if (kinds.has("hd_analog") && kinds.has("ip")) return ["hybrid"];
  if (kinds.has("ip")) return ["ip"];
  return ["hd_analog", "hybrid"];
}

/**
 * Pick cameras for one mount: the cheapest in-stock model of the system, enough units, counting
 * the units of a model the other group already holds (`held`, #1344).
 */
function chooseCamera(
  catalogue: Part[],
  a: Resolved,
  signal: Signal,
  mount: "indoor" | "outdoor",
  count: number,
  held: (p: Part) => number = () => 0,
): Part | null {
  return (
    catalogue
      .filter(
        (p) =>
          isCamera(p) &&
          signalOf(p) === signal &&
          // The engine picks cabled cameras only; Wi-Fi / 4G are the customer's choice (#1350).
          !wireless(p) &&
          mountOk(p, mount) &&
          (a.resolution_mp === null || (num(p, "resolution_mp") ?? 0) >= a.resolution_mp) &&
          wishesOk(p, a) &&
          sellable(p, count + held(p)),
      )
      .sort(byPriorities(a.priorities))[0] ?? null
  );
}

/** A like-for-like camera to replace one that cannot be sold. */
function replacementCamera(s: State, old: Part, quantity: number, picked?: Mount): Part | null {
  const sig = signalOf(old);
  const mp = num(old, "resolution_mp") ?? 0;
  // Never a weaker mount: a camera picked for outside, or that could go outside, is replaced by
  // one that can too.
  const mount = picked === "outdoor" || mountOk(old, "outdoor") ? "outdoor" : "indoor";
  return cheapest(
    s.catalogue.filter(
      (p) =>
        p.variant_id !== old.variant_id &&
        isCamera(p) &&
        signalOf(p) === sig &&
        connectionOf(p) === connectionOf(old) &&
        (num(p, "resolution_mp") ?? 0) >= mp &&
        mountOk(p, mount) &&
        sellable(p, quantity),
    ),
  );
}

const MOUNTS = ["indoor", "outdoor"] as const;
const mountLabel = (mount: Mount) =>
  mount === "indoor" ? t("Indoor camera", "ইনডোর ক্যামেরা") : t("Outdoor camera", "আউটডোর ক্যামেরা");

/** A camera the customer picked, or its in-stock replacement; null (with a check) when neither. */
function pickedCamera(s: State, pick: CameraPick): Line | null {
  const part = s.byVariant.get(pick.variant_id);
  const mount = pick.mount ? { mount: pick.mount } : {};
  if (!part || !isCamera(part)) {
    check(
      s,
      "missing_part",
      "block",
      t("A chosen camera is no longer sold.", "বেছে নেওয়া একটি ক্যামেরা আর বিক্রি হয় না।"),
    );
    return null;
  }
  if (sellable(part, pick.quantity)) {
    const reason = pick.mount ? mountLabel(pick.mount) : undefined;
    return { ...lineOf(part, "camera", pick.quantity, false, reason), ...mount };
  }
  const to = replacementCamera(s, part, pick.quantity, pick.mount);
  if (!to) {
    check(
      s,
      "stock",
      "block",
      t(
        `${part.title}: ${notEnough(part, pick.quantity).en}, and no in-stock match.`,
        `${part.title}: ${notEnough(part, pick.quantity).bn}, মিল আছে এমন কোনো ক্যামেরাও স্টকে নেই।`,
      ),
    );
    s.missing = true;
    return null;
  }
  const reason = swapReason(part, pick.quantity, to);
  s.swaps.push(swapOf("camera", part, to, reason));
  return { ...lineOf(to, "camera", pick.quantity, true, reason), ...mount };
}

/**
 * Mount check (#1344): outdoor spots need cameras made for outdoors (`mountOk`). A warning, not a
 * block: a camera without mount data may still be fine under a roof. Lines with a mount are
 * checked one by one; an old pick of one model for every camera is checked by how many of the
 * picked cameras could go outside.
 */
function mountCheck(s: State, a: Resolved, lines: Line[]) {
  const outdoor = a.cameras.outdoor;
  if (!outdoor || !lines.length) return;
  const outside = (l: Line) => mountOk(s.byVariant.get(l.variant_id)!, "outdoor");
  const byMount = lines.some((l) => l.mount);
  const wrong = lines.filter((l) => (byMount ? l.mount === "outdoor" : true) && !outside(l));
  const fit = byMount
    ? outdoor - wrong.reduce((n, l) => n + l.quantity, 0)
    : lines.filter(outside).reduce((n, l) => n + l.quantity, 0);
  if (!wrong.length || fit >= outdoor) return;
  const title = wrong[0]!.title;
  const spots = outdoor === 1 ? "spot" : "spots";
  check(
    s,
    "camera_mount",
    "warn",
    t(
      `${title} is not made for outdoors (no outdoor or IP66 rating): choose an outdoor camera for the ${outdoor} outdoor ${spots}.`,
      `${title} বাইরের জন্য নয় (আউটডোর বা IP66 রেটিং নেই): বাইরের ${outdoor}টি জায়গার জন্য আউটডোর ক্যামেরা বেছে নিন।`,
    ),
  );
}

function placeCameras(s: State, a: Resolved, picks: Picks | undefined): Line[] {
  const total = a.cameras.indoor + a.cameras.outdoor;
  const lines: Line[] = [];
  // Picks by group (#1344) when every pick names its mount; a group with no pick is the engine's.
  const byMount = !!picks?.cameras?.length && picks.cameras.every((p) => p.mount);
  if (picks?.cameras?.length && !byMount) {
    for (const pick of picks.cameras) {
      const line = pickedCamera(s, { variant_id: pick.variant_id, quantity: pick.quantity });
      if (line) lines.push(line);
    }
    const picked = lines.reduce((n, l) => n + l.quantity, 0);
    if (picked !== total) {
      check(
        s,
        "camera_count",
        "block",
        t(
          `${picked} cameras chosen for ${total} places.`,
          `${total}টি জায়গার জন্য ${picked}টি ক্যামেরা বেছে নেওয়া হয়েছে।`,
        ),
      );
    }
    mountCheck(s, a, lines);
    return lines;
  }

  const signal: Signal = a.system === "ip" ? "ip" : "hd_analog";
  for (const mount of MOUNTS) {
    const count = a.cameras[mount];
    const own = byMount ? picks!.cameras!.filter((p) => p.mount === mount) : [];
    if (own.length) {
      const before = lines.length;
      for (const pick of own) {
        const line = pickedCamera(s, pick);
        if (line) lines.push(line);
      }
      const picked = lines.slice(before).reduce((n, l) => n + l.quantity, 0);
      if (picked !== count) {
        check(
          s,
          "camera_count",
          "block",
          mount === "indoor"
            ? t(
                `${picked} cameras chosen for ${count} indoor places.`,
                `${count}টি ভেতরের জায়গার জন্য ${picked}টি ক্যামেরা বেছে নেওয়া হয়েছে।`,
              )
            : t(
                `${picked} cameras chosen for ${count} outdoor places.`,
                `${count}টি বাইরের জায়গার জন্য ${picked}টি ক্যামেরা বেছে নেওয়া হয়েছে।`,
              ),
        );
      }
      continue;
    }
    if (!count) continue;
    // Units of a model the other group holds: placed already, or picked and placed after this.
    const held = (p: Part) =>
      lines.filter((l) => l.variant_id === p.variant_id).reduce((n, l) => n + l.quantity, 0) +
      (byMount && mount === "indoor"
        ? picks!
            .cameras!.filter((c) => c.mount === "outdoor" && c.variant_id === p.variant_id)
            .reduce((n, c) => n + c.quantity, 0)
        : 0);
    const part = chooseCamera(s.catalogue, a, signal, mount, count, held);
    if (!part) {
      const gaps = dataGaps(s, "camera");
      // Outdoors needs mount data or a weather rating: how many cameras have neither.
      if (mount === "outdoor") {
        const without = s.catalogue.filter(
          (p) =>
            isCamera(p) &&
            p.attributes.indoor_outdoor === undefined &&
            p.attributes.ip_rating === undefined,
        );
        if (without.length)
          gaps.missing_data.push({ key: "indoor_outdoor", products: without.length });
      }
      // A wish that rules cameras out: how many cameras have no value for it.
      for (const w of WISHES) {
        if (!a[w.answer]) continue;
        const without = s.catalogue.filter((p) => isCamera(p) && p.attributes[w.key] === undefined);
        if (without.length) gaps.missing_data.push({ key: w.key, products: without.length });
      }
      check(
        s,
        "missing_part",
        "block",
        mount === "indoor"
          ? t(
              `No ${count} matching indoor cameras are in stock${gapText(gaps)}.`,
              `মিল আছে এমন ${count}টি ইনডোর ক্যামেরা স্টকে নেই।`,
            )
          : t(
              `No ${count} matching outdoor cameras are in stock${gapText(gaps)}.`,
              `মিল আছে এমন ${count}টি আউটডোর ক্যামেরা স্টকে নেই।`,
            ),
        undefined,
        gaps,
      );
      continue;
    }
    lines.push({ ...lineOf(part, "camera", count, true, mountLabel(mount)), mount });
  }
  if (byMount) mountCheck(s, a, lines);
  return lines;
}

/** Recorders that can take these cameras, best first (brand, fewest channels, price). */
function recorderCandidates(
  s: State,
  kinds: Set<Signal>,
  cameras: number,
  brand: string | null,
  priorities: Priority[] = [],
) {
  const sameBrand = s.ctx.settings.prefer_same_brand || priorities.includes("brand_match");
  const signals = recorderSignals(kinds);
  return s.catalogue
    .filter(
      (p) =>
        isRecorder(p) &&
        signals.includes(signalOf(p)!) &&
        num(p, "channels")! >= cameras &&
        sellable(p, 1),
    )
    .sort(
      (a, b) =>
        (sameBrand && brand ? Number(b.brand === brand) - Number(a.brand === brand) : 0) ||
        num(a, "channels")! - num(b, "channels")! ||
        a.price! - b.price!,
    );
}

/** The next channel size up from `recorder` (same signal), cheapest. */
function nextSize(s: State, recorder: Part): Part | null {
  const ch = num(recorder, "channels")!;
  const bigger = s.catalogue.filter(
    (p) =>
      isRecorder(p) &&
      signalOf(p) === signalOf(recorder) &&
      num(p, "channels")! > ch &&
      sellable(p, 1),
  );
  const size = Math.min(...bigger.map((p) => num(p, "channels")!));
  return cheapest(bigger.filter((p) => num(p, "channels") === size));
}

const fixTo = (part: Part, role: LineRole, current: number, label: L10n, quantity = 1): Fix => ({
  role,
  variant_id: part.variant_id,
  title: part.title,
  price_difference: costOf(part, quantity) - current,
  label,
  ...(quantity > 1 ? { quantity } : {}),
});

/**
 * Wi-Fi cameras on an NVR (#1350): one may be cloud-only, whatever its brand, so the package
 * always says the shop confirms it can be added (ONVIF for another brand), and that the Wi-Fi
 * signal must reach each camera spot (spec §2.5).
 */
function wifiOnRecorder(s: State, cameras: Part[], recorder: Part) {
  const wifi = cameras.filter((p) => connectionOf(p) === "wifi");
  if (!wifi.length) return;
  const names = [...new Set(wifi.map((p) => p.title))].join(", ");
  const otherBrand = wifi.some((p) => !p.brand || p.brand !== recorder.brand);
  const coverage = t(
    "Wi-Fi signal must reach each camera spot; a router or extender may be needed.",
    "প্রতিটি ক্যামেরার জায়গায় Wi-Fi সিগন্যাল পৌঁছাতে হবে; রাউটার বা এক্সটেন্ডার লাগতে পারে।",
  );
  check(
    s,
    "wireless",
    "warn",
    otherBrand
      ? t(
          `Check ${names} can be added to ${recorder.title} (another brand: it needs ONVIF support); the shop confirms before installing. ${coverage.en}`,
          `${names} ${recorder.title}-এ যোগ করা যায় কি না যাচাই করুন (অন্য ব্র্যান্ড: ONVIF সমর্থন লাগবে); ইনস্টলের আগে দোকান তা নিশ্চিত করে। ${coverage.bn}`,
        )
      : t(
          `Check ${names} can be added to ${recorder.title}; the shop confirms before installing. ${coverage.en}`,
          `${names} ${recorder.title}-এ যোগ করা যায় কি না যাচাই করুন; ইনস্টলের আগে দোকান তা নিশ্চিত করে। ${coverage.bn}`,
        ),
  );
}

/** 4G cameras (#1350): no recorder link; they record to their own memory card or the cloud. */
function cellularNote(s: State, cameras: Line[]) {
  const n = cameras
    .filter((l) => cellular(s.byVariant.get(l.variant_id)!))
    .reduce((m, l) => m + l.quantity, 0);
  if (!n) return;
  check(
    s,
    "wireless",
    "warn",
    t(
      `${n} 4G ${n === 1 ? "camera records" : "cameras record"} to its own memory card or the cloud, not to the recorder; a memory card and a SIM are not included.`,
      `${n}টি 4G ক্যামেরা রেকর্ডারে নয়, নিজের মেমরি কার্ড বা ক্লাউডে রেকর্ড করে; মেমরি কার্ড ও সিম যোগ করা নেই।`,
    ),
  );
}

function placeRecorder(
  s: State,
  cameraLines: Line[],
  picks: Picks | undefined,
  a: Resolved,
): Part | null {
  // 4G cameras record to their own card or the cloud: no channel (#1350).
  const recorded = cameraLines.filter((l) => !cellular(s.byVariant.get(l.variant_id)!));
  const parts = recorded.map((l) => s.byVariant.get(l.variant_id)!);
  const kinds = new Set(parts.map((p) => signalOf(p)!));
  const count = recorded.reduce((n, l) => n + l.quantity, 0);
  if (!count) return null;
  const brands = new Set(parts.map((p) => p.brand));
  const brand = brands.size === 1 ? [...brands][0]! : null;
  const signals = recorderSignals(kinds);
  const kindText =
    kinds.size > 1
      ? t("a hybrid XVR for analog and IP cameras", "অ্যানালগ ও IP ক্যামেরার জন্য একটি হাইব্রিড XVR")
      : kinds.has("ip")
        ? t("an NVR for IP cameras", "IP ক্যামেরার জন্য একটি NVR")
        : t("an XVR/DVR for HD analog cameras", "HD অ্যানালগ ক্যামেরার জন্য একটি XVR/DVR");

  let recorder: Part | null = null;
  let auto = true;
  const best = recorderCandidates(s, kinds, count, brand, a.priorities)[0] ?? null;
  const pick = picks?.recorder ? s.byVariant.get(picks.recorder.variant_id) : undefined;
  if (pick && isRecorder(pick)) {
    if (!sellable(pick, 1)) {
      if (best) {
        const reason = swapReason(pick, 1, best);
        s.swaps.push(swapOf("recorder", pick, best, reason));
        recorder = best;
      }
    } else {
      recorder = pick;
      auto = false;
    }
  } else {
    recorder = best;
  }
  if (!recorder) {
    const gaps = dataGaps(s, "recorder");
    check(
      s,
      "missing_part",
      "block",
      t(
        `No recorder in stock fits ${count} cameras: it needs ${kindText.en}${gapText(gaps)}.`,
        `${count}টি ক্যামেরার জন্য স্টকে কোনো রেকর্ডার নেই: দরকার ${kindText.bn}।`,
      ),
      undefined,
      gaps,
    );
    return null;
  }

  const sig = signalOf(recorder)!;
  if (!signals.includes(sig)) {
    check(
      s,
      "recorder_signal",
      "block",
      t(
        `${recorder.title} does not take these cameras: they need ${kindText.en}.`,
        `${recorder.title} এই ক্যামেরাগুলোর সঙ্গে চলে না: দরকার ${kindText.bn}।`,
      ),
      best
        ? fixTo(
            best,
            "recorder",
            recorder.price!,
            t(`Switch to ${best.title}`, `${best.title} নিন`),
          )
        : undefined,
    );
  } else {
    check(
      s,
      "recorder_signal",
      "ok",
      t(
        `The recorder takes these cameras: ${kindText.en}.`,
        `রেকর্ডারটি এই ক্যামেরাগুলোর সঙ্গে চলে: ${kindText.bn}।`,
      ),
    );
  }
  const channels = num(recorder, "channels")!;
  if (channels < count) {
    const bigger = recorderCandidates(s, kinds, count, brand, a.priorities)[0];
    check(
      s,
      "recorder_channels",
      "block",
      t(
        `${count} cameras but ${channels} channels.`,
        `${count}টি ক্যামেরা, কিন্তু চ্যানেল ${channels}টি।`,
      ),
      bigger
        ? fixTo(
            bigger,
            "recorder",
            recorder.price!,
            t(
              `${num(bigger, "channels")}-channel ${bigger.title}: ${signed(bigger.price! - recorder.price!)}`,
              `${num(bigger, "channels")}-চ্যানেল ${bigger.title}: ${signed(bigger.price! - recorder.price!)}`,
            ),
          )
        : undefined,
    );
  } else if (channels === count && s.ctx.settings.suggest_next_channel_size) {
    const up = nextSize(s, recorder);
    check(
      s,
      "channels_full",
      "warn",
      t(
        `${count} of ${channels} channels used: no room to add a camera later.`,
        `${channels}টির মধ্যে ${count}টি চ্যানেল ব্যবহার হচ্ছে: পরে ক্যামেরা যোগ করার জায়গা নেই।`,
      ),
      up
        ? fixTo(
            up,
            "recorder",
            recorder.price!,
            t(
              `${num(up, "channels")}-channel ${up.title}: ${signed(up.price! - recorder.price!)}`,
              `${num(up, "channels")}-চ্যানেল ${up.title}: ${signed(up.price! - recorder.price!)}`,
            ),
          )
        : undefined,
    );
  } else {
    check(
      s,
      "recorder_channels",
      "ok",
      t(
        `${count} of ${channels} channels used.`,
        `${channels}টির মধ্যে ${count}টি চ্যানেল ব্যবহার হচ্ছে।`,
      ),
    );
  }
  wifiOnRecorder(s, parts, recorder);
  s.lines.push(
    lineOf(
      recorder,
      "recorder",
      1,
      auto,
      auto
        ? t(
            `${channels}-channel recorder for ${count} cameras`,
            `${count}টি ক্যামেরার জন্য ${channels}-চ্যানেল রেকর্ডার`,
          )
        : undefined,
    ),
  );
  return recorder;
}

function storageFor(
  s: State,
  a: Resolved,
  cameras: Line[],
  recorder: Part | null,
  picks: Picks | undefined,
): StorageEstimate | null {
  const settings = s.ctx.settings;
  let gbDay = 0;
  let mbpsAll = 0;
  let recorded = 0;
  const resolutions = new Set<number | null>();
  let tableOnly = true;
  for (const l of cameras) {
    const camera = s.byVariant.get(l.variant_id)!;
    if (cellular(camera)) continue;
    const mbps = cameraMbps(camera, settings);
    if (mbps === null) return null;
    gbDay += gbPerDay(mbps) * l.quantity;
    mbpsAll += mbps * l.quantity;
    recorded += l.quantity;
    resolutions.add(num(camera, "resolution_mp"));
    // The shop's H.265 table, not the product's own figure (#1339: only then say "H.265").
    if ((num(camera, "bitrate_mbps_est") ?? 0) > 0) tableOnly = false;
  }
  if (!gbDay) return null;
  const factor = a.recording === "motion" ? settings.motion_multiplier : 1;
  const target = a.target_days;
  const maxTb = recorder ? num(recorder, "max_hdd_tb")! : Infinity;
  const daysAt = (tb: number) => daysOn(tb * factor, gbDay);
  const label = (days: number): DiskOption["label"] =>
    days < target ? "too_small" : days < target * 1.25 ? "just_enough" : "recommended";
  const fitting = s.catalogue
    .filter((p) => isDisk(p) && sellable(p, 1) && num(p, "storage_tb")! <= maxTb)
    .sort((x, y) => num(x, "storage_tb")! - num(y, "storage_tb")! || x.price! - y.price!);
  // Surveillance disks (built for always-on writing) are the only ones offered while the shop has
  // one that fits; desktop disks and memory cards come back only when it has none (#1352).
  const disks = surveillanceOnly(fitting);
  const options: DiskOption[] = disks.map((p) => {
    const days = daysAt(num(p, "storage_tb")!);
    return {
      variant_id: p.variant_id,
      title: p.title,
      storage_tb: num(p, "storage_tb")!,
      price: p.price!,
      days,
      label: label(days),
      ...(isSurveillance(p) ? { surveillance: true } : {}),
    };
  });

  let disk: Part | null = null;
  let auto = true;
  const pick = picks?.disk ? s.byVariant.get(picks.disk.variant_id) : undefined;
  const best =
    disks.find((p) => label(daysAt(num(p, "storage_tb")!)) === "recommended") ??
    disks.find((p) => label(daysAt(num(p, "storage_tb")!)) === "just_enough") ??
    disks[disks.length - 1] ??
    null;
  if (pick && isDisk(pick)) {
    if (sellable(pick, picks!.disk!.quantity)) {
      disk = pick;
      auto = false;
    } else if (best) {
      const reason = swapReason(pick, picks!.disk!.quantity, best);
      s.swaps.push(swapOf("disk", pick, best, reason));
      disk = best;
    }
  } else {
    disk = best;
  }

  const quantity = disk && !auto ? picks!.disk!.quantity : 1;
  if (!disk) {
    if (recorder)
      check(
        s,
        "missing_part",
        "block",
        t(
          `No hard disk in stock fits this recorder${gapText(dataGaps(s, "disk"))}.`,
          "এই রেকর্ডারের উপযুক্ত কোনো হার্ড ডিস্ক স্টকে নেই।",
        ),
        undefined,
        dataGaps(s, "disk"),
      );
  } else if (recorder) {
    const tb = num(disk, "storage_tb")!;
    const bays = num(recorder, "hdd_bays")!;
    if (tb > maxTb) {
      const fit = best && num(best, "storage_tb")! <= maxTb ? best : null;
      check(
        s,
        "disk_size",
        "block",
        t(
          `${recorder.title} takes disks up to ${maxTb} TB; ${disk.title} is ${tb} TB.`,
          `${recorder.title}-এ সর্বোচ্চ ${maxTb} TB ডিস্ক চলে; ${disk.title} ${tb} TB।`,
        ),
        fit
          ? fixTo(
              fit,
              "disk",
              costOf(disk, quantity),
              t(`Switch to ${fit.title}`, `${fit.title} নিন`),
            )
          : undefined,
      );
    } else {
      check(
        s,
        "disk_size",
        "ok",
        t(
          `The disk fits (up to ${maxTb} TB per bay).`,
          `ডিস্কটি চলবে (প্রতি বে-তে সর্বোচ্চ ${maxTb} TB)।`,
        ),
      );
    }
    if (quantity > bays) {
      check(
        s,
        "disk_bays",
        "block",
        t(
          `${quantity} disks but ${bays} bay${bays === 1 ? "" : "s"}.`,
          `${quantity}টি ডিস্ক, কিন্তু বে ${bays}টি।`,
        ),
      );
    }
  }
  if (disk) {
    s.lines.push(
      lineOf(
        disk,
        "disk",
        quantity,
        auto,
        auto
          ? t(`Smallest disk for about ${target} days`, `প্রায় ${target} দিনের জন্য সবচেয়ে ছোট ডিস্ক`)
          : undefined,
      ),
    );
  }
  const diskTb = disk ? num(disk, "storage_tb")! * quantity : null;
  const continuous = diskTb !== null ? daysOn(diskTb, gbDay) : null;
  const motion = diskTb !== null ? daysOn(diskTb * settings.motion_multiplier, gbDay) : null;
  const days = a.recording === "motion" ? motion : continuous;
  if (days !== null) {
    check(
      s,
      "storage_days",
      days < target ? "warn" : "ok",
      t(
        `About ${days} days of recording (estimate); you asked for ${target}.`,
        `প্রায় ${days} দিনের রেকর্ডিং (আনুমানিক); আপনি চেয়েছেন ${target} দিন।`,
      ),
    );
  }
  return {
    estimate: true,
    gb_per_day: Math.round(gbDay * 10) / 10,
    disk_tb: diskTb,
    days_continuous: continuous,
    days_motion: motion,
    target_days: target,
    assumed: {
      cameras: recorded,
      resolution_mp: resolutions.size === 1 ? [...resolutions][0]! : null,
      bitrate_mbps: Math.round((mbpsAll / recorded) * 10) / 10,
      motion_multiplier: settings.motion_multiplier,
      settings_bitrate: tableOnly,
    },
    need_tb: Math.round((gbDay * target) / factor / 100) / 10,
    disks: options,
  };
}

function placePoe(s: State, cameras: Line[], recorder: Part | null, picks: Picks | undefined) {
  // Only cabled IP cameras take a PoE port and budget; Wi-Fi / 4G cameras have adapters (#1350).
  const ip = cameras
    .filter((l) => connectionOf(s.byVariant.get(l.variant_id)!) === "poe")
    .reduce((n, l) => n + l.quantity, 0);
  if (!ip) return;
  const { need, best, multi, nvr, rest, combo, mbps, restMbps } = poePlan(
    s.catalogue,
    ip,
    recorder,
    s.ctx.settings,
    streamMbps(cameras, s.byVariant, s.ctx.settings),
  );
  const recorderPoe =
    recorder &&
    (num(recorder, "poe_ports") ?? 0) >= ip &&
    (num(recorder, "poe_budget_w") ?? 0) >= need;
  const pick = picks?.poe_switch ? s.byVariant.get(picks.poe_switch.variant_id) : undefined;
  // "2 × Switch" when the package takes more than one (issue 1353).
  const named = (p: Part, units: number) => (units > 1 ? `${units} × ${p.title}` : p.title);

  if (recorderPoe && picks?.poe_switch === undefined) {
    check(
      s,
      "poe_ports",
      "ok",
      t(
        `The NVR powers ${ip} cameras (${need} W needed).`,
        `NVR থেকেই ${ip}টি ক্যামেরা পাওয়ার পায় (${need} W দরকার)।`,
      ),
    );
    return;
  }
  if (picks?.poe_switch === null && !recorderPoe) {
    check(
      s,
      "poe_ports",
      "block",
      t(
        `${ip} IP cameras need PoE: add a PoE switch.`,
        `${ip}টি IP ক্যামেরার জন্য PoE লাগবে: একটি PoE সুইচ যোগ করুন।`,
      ),
      best
        ? fixTo(best, "poe_switch", 0, t(`Add ${best.title}`, `${best.title} যোগ করুন`))
        : combo
          ? fixTo(
              combo.part,
              "poe_switch",
              0,
              t(
                `Add ${named(combo.part, combo.units)}`,
                `${named(combo.part, combo.units)} যোগ করুন`,
              ),
              combo.units,
            )
          : undefined,
    );
    return;
  }
  let sw: Part | null = null;
  let units = 1;
  let auto = true;
  if (pick && isPoeSwitch(pick)) {
    // No single switch is enough: the picked model, as many as it takes. The pick's own quantity
    // is ignored, so a stale count (fewer cameras since) never keeps extra switches.
    const want = multi ? (switchUnits(pick, rest, s.ctx.settings) ?? 1) : 1;
    if (sellable(pick, want)) {
      sw = pick;
      units = want;
      auto = false;
    } else if (best) {
      const reason = swapReason(pick, 1, best);
      s.swaps.push(swapOf("poe_switch", pick, best, reason));
      sw = best;
    } else if (combo) {
      s.swaps.push(swapOf("poe_switch", pick, combo.part, swapReason(pick, want, combo.part)));
      sw = combo.part;
      units = combo.units;
    }
  } else if (best) {
    sw = best;
  } else if (combo) {
    sw = combo.part;
    units = combo.units;
  }
  if (!sw) {
    check(
      s,
      "missing_part",
      "block",
      t(
        `No PoE switch in stock powers ${ip} cameras (${need} W)${gapText(dataGaps(s, "poe_switch"))}.`,
        `${ip}টি ক্যামেরা (${need} W) চালাতে পারে এমন কোনো PoE সুইচ স্টকে নেই।`,
      ),
    );
    return;
  }
  const ports = num(sw, "poe_ports")!;
  const budget = num(sw, "poe_budget_w")!;
  if (!multi) {
    const fix =
      best && best.variant_id !== sw.variant_id
        ? fixTo(
            best,
            "poe_switch",
            sw.price!,
            t(
              `Switch to ${best.title}: ${signed(best.price! - sw.price!)}`,
              `${best.title} নিন: ${signed(best.price! - sw.price!)}`,
            ),
          )
        : undefined;
    check(
      s,
      "poe_ports",
      ports < ip ? "block" : ports === ip ? "warn" : "ok",
      ports < ip
        ? t(
            `${ip} IP cameras but ${ports} PoE ports.`,
            `${ip}টি IP ক্যামেরা, কিন্তু PoE পোর্ট ${ports}টি।`,
          )
        : t(`${ip} of ${ports} PoE ports used.`, `${ports}টির মধ্যে ${ip}টি PoE পোর্ট ব্যবহার হচ্ছে।`),
      ports < ip ? fix : undefined,
    );
    check(
      s,
      "poe_budget",
      budget < need ? "block" : "ok",
      budget < need
        ? t(
            `${ip} cameras need about ${need} W (with ${s.ctx.settings.poe_spare_percent}% spare); this switch gives ${budget} W.`,
            `${ip}টি ক্যামেরার জন্য প্রায় ${need} W দরকার (${s.ctx.settings.poe_spare_percent}% বাড়তি সহ); এই সুইচ দেয় ${budget} W।`,
          )
        : t(
            `PoE power ${need} of ${budget} W (with spare).`,
            `PoE পাওয়ার ${budget} W-এর মধ্যে ${need} W (বাড়তি সহ)।`,
          ),
      budget < need ? fix : undefined,
    );
    s.lines.push(
      lineOf(
        sw,
        "poe_switch",
        1,
        auto,
        auto ? t(`PoE for ${ip} IP cameras`, `${ip}টি IP ক্যামেরার PoE`) : undefined,
      ),
    );
    uplinkCheck(s, sw, mbps);
    return;
  }

  // Several switches, or a switch beside the NVR's own PoE ports (issue 1353). The port check
  // counts the uplinks: the first switch's goes to the NVR's LAN port (or the router), each further
  // one takes a PoE port of
  // the switch before it.
  const current = costOf(sw, units);
  const fix =
    combo && (combo.part.variant_id !== sw.variant_id || combo.units !== units)
      ? fixTo(
          combo.part,
          "poe_switch",
          current,
          t(
            `Switch to ${named(combo.part, combo.units)}: ${signed(costOf(combo.part, combo.units) - current)}`,
            `${named(combo.part, combo.units)} নিন: ${signed(costOf(combo.part, combo.units) - current)}`,
          ),
          combo.units,
        )
      : undefined;
  const free = switchPorts(sw, units);
  const restNeed = poeNeedW(rest, s.ctx.settings);
  const total = budget * units;
  const powered = camerasOnBudget(budget, s.ctx.settings) * units;
  const onNvr = nvr
    ? t(`The NVR powers ${nvr} cameras; `, `NVR থেকে ${nvr}টি ক্যামেরা পাওয়ার পায়; `)
    : t("", "");
  const where = units > 1 ? t(`${units} switches`, `${units}টি সুইচে`) : t("the switch", "সুইচে");
  const uplink =
    units > 1 && chainsOnUplink(sw)
      ? t(
          "the first switch's uplink goes to the NVR's LAN port (or the router), each other switch's to the second uplink port of the one before",
          "প্রথম সুইচের আপলিংক NVR-এর LAN পোর্টে (বা রাউটারে), বাকি প্রতিটি সুইচের আপলিংক আগের সুইচের দ্বিতীয় আপলিংক পোর্টে",
        )
      : units > 1
        ? t(
            `the first switch's uplink goes to the NVR's LAN port (or the router), each other switch's to a PoE port of the one before (${units - 1} ${units - 1 === 1 ? "port" : "ports"})`,
            `প্রথম সুইচের আপলিংক NVR-এর LAN পোর্টে (বা রাউটারে), বাকি প্রতিটি সুইচের আপলিংক আগের সুইচের একটি PoE পোর্টে (${units - 1}টি পোর্ট)`,
          )
        : t(
            "its uplink goes to the NVR's LAN port (or the router)",
            "এর আপলিংক NVR-এর LAN পোর্টে (বা রাউটারে) যায়",
          );
  check(
    s,
    "poe_ports",
    free < rest ? "block" : free === rest ? "warn" : "ok",
    free < rest
      ? t(
          `${onNvr.en}${rest} IP cameras but ${free} free PoE ports on ${where.en} (${uplink.en}).`,
          `${onNvr.bn}${rest}টি IP ক্যামেরা, কিন্তু ${where.bn} খালি PoE পোর্ট ${free}টি (${uplink.bn})।`,
        )
      : t(
          `${onNvr.en}${rest} of ${free} free PoE ports used on ${where.en} (${uplink.en}).`,
          `${onNvr.bn}${where.bn} ${free}টি খালি PoE পোর্টের মধ্যে ${rest}টি ব্যবহার হচ্ছে (${uplink.bn})।`,
        ),
    free < rest ? fix : undefined,
  );
  check(
    s,
    "poe_budget",
    powered < rest ? "block" : "ok",
    powered < rest
      ? t(
          `${rest} cameras need about ${restNeed} W (with ${s.ctx.settings.poe_spare_percent}% spare); ${where.en} give ${total} W (${budget} W each).`,
          `${rest}টি ক্যামেরার জন্য প্রায় ${restNeed} W দরকার (${s.ctx.settings.poe_spare_percent}% বাড়তি সহ); ${where.bn} মোট ${total} W (প্রতিটি ${budget} W)।`,
        )
      : t(
          `PoE power ${restNeed} of ${total} W (with spare) on ${where.en}.`,
          `${where.bn} PoE পাওয়ার ${total} W-এর মধ্যে ${restNeed} W (বাড়তি সহ)।`,
        ),
    powered < rest ? fix : undefined,
  );
  s.lines.push(
    lineOf(
      sw,
      "poe_switch",
      units,
      auto,
      auto
        ? nvr
          ? t(
              `PoE for ${rest} IP cameras (the NVR powers ${nvr})`,
              `${rest}টি IP ক্যামেরার PoE (NVR থেকে ${nvr}টি)`,
            )
          : t(
              `PoE for ${ip} IP cameras on ${units} switches`,
              `${units}টি সুইচে ${ip}টি IP ক্যামেরার PoE`,
            )
        : undefined,
    ),
  );
  uplinkCheck(s, sw, restMbps);
}

/**
 * Issue 1518: the video over the (first) switch's uplink, when its speed is known and the video
 * takes more than UPLINK_MAX_SHARE of it. The engine already preferred a faster switch in stock.
 */
function uplinkCheck(s: State, sw: Part, mbps: number) {
  if (!slowUplink(sw, mbps)) return;
  const speed = num(sw, "uplink_speed_mbps")!;
  // Rounded up: never shown as less than it is.
  const load = Math.ceil(mbps);
  const share = UPLINK_MAX_SHARE * 100;
  // Already gigabit or more: only a faster uplink helps (review of PR 1540).
  const better =
    speed >= 1000
      ? t(
          "A switch with a faster uplink (2.5G / 10G) is better; ask us.",
          "আরও দ্রুত আপলিংকের (2.5G / 10G) সুইচ ভালো; আমাদের জিজ্ঞেস করুন।",
        )
      : t(
          "A switch with a gigabit uplink is better; ask us.",
          "গিগাবিট আপলিংকের সুইচ ভালো; আমাদের জিজ্ঞেস করুন।",
        );
  check(
    s,
    "uplink",
    "warn",
    t(
      `About ${load} Mbps of video goes over the switch's ${speed} Mbps uplink, more than ${share}% of it: video may stutter. ${better.en}`,
      `সুইচের ${speed} Mbps আপলিংক দিয়ে প্রায় ${load} Mbps ভিডিও যাবে, যা এর ${share}%-এর বেশি: ভিডিও আটকে যেতে পারে। ${better.bn}`,
    ),
  );
}

/** An accessory from settings, or a warning that it is not added. */
function accessory(
  s: State,
  variantId: string | null,
  role: LineRole,
  quantity: number,
  reason: L10n,
  id: CheckId,
  missing: L10n,
) {
  if (!quantity) return;
  const part = variantId ? s.byVariant.get(variantId) : undefined;
  if (!part || !sellable(part, quantity)) {
    check(s, id, "warn", missing);
    return;
  }
  s.lines.push(lineOf(part, role, quantity, true, reason));
  check(s, id, "ok", reason);
}

function placeAccessories(s: State, a: Resolved, cameras: Line[]) {
  const acc = s.ctx.settings.accessories;
  const analog = cameras
    .filter((l) => signalOf(s.byVariant.get(l.variant_id)!) === "hd_analog")
    .reduce((n, l) => n + l.quantity, 0);
  const units = (keep: (p: Part) => boolean) =>
    cameras.filter((l) => keep(s.byVariant.get(l.variant_id)!)).reduce((n, l) => n + l.quantity, 0);
  // Cabled IP cameras only: Wi-Fi / 4G cameras run no cable (#1350).
  const ip = units((p) => connectionOf(p) === "poe");
  const wirelessUnits = units((p) => wireless(p) && takes12v(p));
  if (analog && a.analog_cable === "cat6") {
    const units = s.ctx.settings.balun_units_per_camera;
    accessory(
      s,
      acc.balun,
      "balun",
      analog * units,
      t(
        `Video baluns for ${analog} analog cameras over Cat6`,
        `Cat6-এ ${analog}টি অ্যানালগ ক্যামেরার জন্য ভিডিও বালুন`,
      ),
      "balun",
      t(
        `Add video baluns: ${analog * units} for ${analog} analog cameras over Cat6 (or use coax).`,
        `${analog}টি অ্যানালগ ক্যামেরার জন্য ${analog * units}টি ভিডিও বালুন লাগবে (অথবা কোঅ্যাক্স ব্যবহার করুন)।`,
      ),
    );
  }
  if (analog) {
    accessory(
      s,
      acc.power_adapter_12v,
      "power_adapter",
      analog,
      t(
        `One 12 V power adapter per analog camera`,
        `প্রতিটি অ্যানালগ ক্যামেরার জন্য একটি 12 V অ্যাডাপ্টার`,
      ),
      "power",
      t(
        `Each analog camera needs its own 12 V power: add ${analog} adapters.`,
        `প্রতিটি অ্যানালগ ক্যামেরার আলাদা 12 V পাওয়ার লাগে: ${analog}টি অ্যাডাপ্টার যোগ করুন।`,
      ),
    );
  }
  if (wirelessUnits) {
    accessory(
      s,
      acc.power_adapter_12v,
      "power_adapter",
      wirelessUnits,
      t(
        `One 12 V power adapter per Wi-Fi / 4G camera`,
        `প্রতিটি Wi-Fi / 4G ক্যামেরার জন্য একটি 12 V অ্যাডাপ্টার`,
      ),
      "power",
      t(
        `Each Wi-Fi / 4G camera needs its own 12 V power: add ${wirelessUnits} adapters.`,
        `প্রতিটি Wi-Fi / 4G ক্যামেরার আলাদা 12 V পাওয়ার লাগে: ${wirelessUnits}টি অ্যাডাপ্টার যোগ করুন।`,
      ),
    );
  }
  const metres = (n: number) => Math.round(n * a.cable_m_per_camera);
  const cat6 = ip + (a.analog_cable === "cat6" ? analog : 0);
  const coax = a.analog_cable === "coax" ? analog : 0;
  if (cat6)
    accessory(
      s,
      acc.cat6_per_m,
      "cable",
      metres(cat6),
      t(
        `Cat6 cable, ${a.cable_m_per_camera} m per camera`,
        `Cat6 ক্যাবল, প্রতি ক্যামেরা ${a.cable_m_per_camera} m`,
      ),
      "missing_part",
      t(
        `Cable is not included: about ${metres(cat6)} m of Cat6.`,
        `ক্যাবল যোগ করা নেই: প্রায় ${metres(cat6)} m Cat6।`,
      ),
    );
  if (coax)
    accessory(
      s,
      acc.coax_per_m,
      "cable",
      metres(coax),
      t(
        `Coax cable, ${a.cable_m_per_camera} m per camera`,
        `কোঅ্যাক্স ক্যাবল, প্রতি ক্যামেরা ${a.cable_m_per_camera} m`,
      ),
      "missing_part",
      t(
        `Cable is not included: about ${metres(coax)} m of coax.`,
        `ক্যাবল যোগ করা নেই: প্রায় ${metres(coax)} m কোঅ্যাক্স।`,
      ),
    );
}

/** Step 6 add-ons in their order (the contract's `ADDONS`; type-only import here). */
const ADDONS: readonly Addon[] = ["rack", "monitor"];

const ADDON_TEXT: Record<Addon, { name: L10n }> = {
  rack: { name: t("server rack", "সার্ভার র‍্যাক") },
  monitor: { name: t("monitor", "মনিটর") },
};

/** The add-ons staff chose in Builder rules (#1341), with today's price and stock. */
function addonOffers(s: State): AddonOffer[] {
  return ADDONS.flatMap((id) => {
    const variant = s.ctx.settings.accessories[id];
    const part = variant ? s.byVariant.get(variant) : undefined;
    if (!part) return [];
    return [
      {
        id,
        variant_id: part.variant_id,
        title: part.title,
        price: part.price,
        in_stock: part.price !== null && sellable(part, 1),
      },
    ];
  });
}

/**
 * Optional add-ons (#1341): one line each that the customer asked for, when staff chose the
 * product and one is in stock with a price; otherwise a warning, never a swap or a substitute.
 */
function placeAddons(s: State, a: Resolved) {
  for (const id of a.addons) {
    const variant = s.ctx.settings.accessories[id];
    const part = variant ? s.byVariant.get(variant) : undefined;
    const { name } = ADDON_TEXT[id];
    if (!part || part.price === null || !sellable(part, 1)) {
      check(
        s,
        "addon",
        "warn",
        t(
          `The ${name.en} you asked for is not available right now, so it is not in the package.`,
          `আপনার চাওয়া ${name.bn} এখন পাওয়া যাচ্ছে না, তাই প্যাকেজে নেই।`,
        ),
      );
      continue;
    }
    s.lines.push(lineOf(part, id, 1, false));
  }
}

function placeInstallation(s: State, a: Resolved, cameraCount: number): Installation {
  const settings = s.ctx.settings;
  if (!s.ctx.installs) return { mode: "off", amount: null, extras: [], quoted_separately: [] };
  if (a.installation.choice === "self")
    return { mode: "self", amount: null, extras: [], quoted_separately: [] };
  const phone = settings.installation.pricing === "phone";
  const conduit = Math.max(0, Math.round(a.installation.conduit_m ?? 0));
  if (conduit) {
    accessory(
      s,
      settings.accessories.conduit_per_m,
      "conduit",
      conduit,
      t(`PVC conduit, ${conduit} m`, `PVC কন্ডুইট, ${conduit} m`),
      "installation",
      t(
        `Conduit (${conduit} m) is quoted separately.`,
        `কন্ডুইট (${conduit} m)-এর দাম আলাদা জানানো হবে।`,
      ),
    );
  }
  // Priced over the phone (owner, 16 Dec 2026): no amount, no band, no survey quote; the total is
  // the parts only. Travel, height and conduit are part of that call.
  if (phone) return { mode: "phone", amount: null, extras: [], quoted_separately: [] };
  const items = s.lines.reduce((n, l) => n + l.total, 0);
  const band = installBand(items, settings);
  const quoted: L10n[] = [];
  if (a.installation.outside_dhaka) {
    const msg = t(
      "Travel outside Dhaka is quoted separately.",
      "ঢাকার বাইরে যাতায়াতের খরচ আলাদা জানানো হবে।",
    );
    quoted.push(msg);
    check(s, "outside_dhaka", "warn", msg);
  }
  if (band === null) {
    check(
      s,
      "installation",
      "warn",
      t(
        "A package this size gets a site-survey quote for installation.",
        "এত বড় প্যাকেজের ইনস্টলেশনের দাম সাইট সার্ভের পর জানানো হবে।",
      ),
    );
    return { mode: "survey", amount: null, extras: [], quoted_separately: quoted };
  }
  const high = Math.min(
    cameraCount,
    Math.max(0, Math.round(a.installation.cameras_above_15ft ?? 0)),
  );
  const extras =
    high && settings.installation.above_15ft_per_camera > 0
      ? [
          {
            label: t(`${high} cameras above 15 ft`, `১৫ ফুটের ওপরে ${high}টি ক্যামেরা`),
            amount: high * settings.installation.above_15ft_per_camera,
          },
        ]
      : [];
  const amount = band + extras.reduce((n, e) => n + e.amount, 0);
  check(s, "installation", "ok", t(`Installation ${taka(amount)}.`, `ইনস্টলেশন ${taka(amount)}।`));
  return { mode: "band", amount, extras, quoted_separately: quoted };
}

/**
 * Margin guard (#560): the lines whose cost is known must sell for at least cost + the shop's
 * minimum margin. Lines without a cost are left out (a shop may have none yet). The message never
 * shows a cost: the customer is offered an engineer instead.
 */
function marginGuard(s: State) {
  let cost = 0;
  let price = 0;
  for (const l of s.lines) {
    const c = s.byVariant.get(l.variant_id)?.cost;
    if (typeof c !== "number" || c <= 0) continue;
    cost += c * l.quantity;
    price += l.total;
  }
  if (cost > 0 && price < cost * (1 + s.ctx.min_margin_pct / 100)) {
    check(
      s,
      "margin",
      "block",
      t(
        "This package cannot be priced online: ask an engineer for a quote.",
        "এই প্যাকেজের দাম অনলাইনে দেওয়া যাচ্ছে না: কোটেশনের জন্য একজন ইঞ্জিনিয়ারকে জিজ্ঞেস করুন।",
      ),
    );
  }
}

/**
 * Stock across lines: the same variant can be on several lines (two camera picks of one model,
 * two accessory settings naming one product, a pick that is also an accessory). Lines of one
 * variant and role are merged; when the package needs more of a variant than can be sold, the
 * package is blocked with a `stock` check.
 */
function stockAcrossLines(s: State) {
  const merged: Line[] = [];
  for (const l of s.lines) {
    const same = merged.find((m) => m.variant_id === l.variant_id && m.role === l.role);
    if (!same) {
      merged.push({ ...l });
      continue;
    }
    same.quantity += l.quantity;
    // One cart line: its quantity may reach a tier (issue 1510).
    const part = s.byVariant.get(same.variant_id)!;
    same.unit_price = unitPrice(part, same.quantity);
    same.total = costOf(part, same.quantity);
    same.auto = same.auto && l.auto;
    // One model for both groups (#1344): the line covers every camera, so no single mount.
    if (same.mount !== l.mount) {
      delete same.mount;
      delete same.reason;
    }
  }
  s.lines = merged;
  const need = new Map<string, number>();
  for (const l of merged) need.set(l.variant_id, (need.get(l.variant_id) ?? 0) + l.quantity);
  for (const [variant, quantity] of need) {
    const part = s.byVariant.get(variant)!;
    if (sellable(part, quantity)) continue;
    const short = notEnough(part, quantity);
    check(
      s,
      "stock",
      "block",
      t(
        `${part.title}: ${quantity} needed. ${short.en}.`,
        `${part.title}: ${quantity}টি দরকার। ${short.bn}।`,
      ),
    );
  }
}

/** Lines whose price is not the one the customer saw: the old and new price, and why. */
function priceChanges(s: State, seen: Record<string, number> | undefined) {
  if (!seen) return;
  for (const l of s.lines) {
    const was = seen[l.variant_id];
    if (typeof was !== "number" || was === l.unit_price) continue;
    // A line moved to another quantity tier (issue 1510): a price level of today, not a change.
    const part = s.byVariant.get(l.variant_id);
    if (part && (was === part.price || (part.tiers ?? []).some((t) => t.amount === was))) continue;
    check(
      s,
      "price_changed",
      "warn",
      t(
        `${l.title}: ${taka(was)} → ${taka(l.unit_price)} (today's price; prices are confirmed when you order).`,
        `${l.title}: ${taka(was)} → ${taka(l.unit_price)} (আজকের দাম; অর্ডারের সময় দাম নিশ্চিত হয়)।`,
      ),
      undefined,
      { price_change: { variant_id: l.variant_id, from: was, to: l.unit_price } },
    );
  }
}

/**
 * A wish no camera's data can answer: said in a `preference` check, and not applied (applying it
 * would rule out every camera for a value nobody entered). Never guessed either way.
 */
function wishGaps(s: State, a: Resolved) {
  for (const w of WISHES) {
    if (!a[w.answer]) continue;
    if (s.catalogue.some((p) => isCamera(p) && typeof p.attributes[w.key] === "boolean")) continue;
    a[w.answer] = false;
    check(
      s,
      "preference",
      "warn",
      w.answer === "colour_at_night"
        ? t(
            "Colour at night could not be checked: no camera has that information yet (data missing: night_colour).",
            "রাতে রঙিন ছবি যাচাই করা যায়নি: কোনো ক্যামেরায় এই তথ্য এখনো নেই।",
          )
        : t(
            "Audio could not be checked: no camera has that information yet (data missing: audio).",
            "অডিও যাচাই করা যায়নি: কোনো ক্যামেরায় এই তথ্য এখনো নেই।",
          ),
      undefined,
      { missing_data: [{ key: w.key, products: 0 }] },
    );
  }
}

/** The customer's own recorder: channels checked only when they gave the count. */
function ownRecorder(s: State, a: Resolved, count: number) {
  const ch = a.recorder_channels;
  if (ch === null) {
    check(
      s,
      "recorder_channels",
      "warn",
      t(
        `Using your own recorder: make sure it has at least ${count} free channels for these cameras.`,
        `আপনার নিজের রেকর্ডার: এই ক্যামেরাগুলোর জন্য অন্তত ${count}টি খালি চ্যানেল আছে কি না দেখে নিন।`,
      ),
    );
  } else if (ch < count) {
    check(
      s,
      "recorder_channels",
      "block",
      t(
        `${count} cameras but your recorder has ${ch} channels.`,
        `${count}টি ক্যামেরা, কিন্তু আপনার রেকর্ডারে চ্যানেল ${ch}টি।`,
      ),
    );
  } else if (ch === count) {
    check(
      s,
      "channels_full",
      "warn",
      t(
        `${count} of ${ch} channels of your recorder used.`,
        `আপনার রেকর্ডারের ${ch}টির মধ্যে ${count}টি চ্যানেল ব্যবহার হচ্ছে।`,
      ),
    );
  } else {
    check(
      s,
      "recorder_channels",
      "ok",
      t(
        `${count} of ${ch} channels of your recorder used.`,
        `আপনার রেকর্ডারের ${ch}টির মধ্যে ${count}টি চ্যানেল ব্যবহার হচ্ছে।`,
      ),
    );
  }
}

/**
 * The system suggested for these answers (#1337): exactly what Quick quote would build for the
 * same place, cameras and wishes (`quickQuote`). Everything else the customer chose (system,
 * picks, days, cable, installation) is left out, so the tag stays put when they choose the
 * other system.
 */
function suggestedSystem(req: EvaluateRequest, catalogue: Part[], ctx: EngineContext): SystemType {
  const a = req.answers;
  return quickQuote(
    {
      place: a.place,
      indoor: a.cameras.indoor,
      outdoor: a.cameras.outdoor,
      ...(a.has_recorder !== undefined ? { has_recorder: a.has_recorder } : {}),
      ...(a.recorder_channels !== undefined ? { recorder_channels: a.recorder_channels } : {}),
      ...(a.colour_at_night !== undefined ? { colour_at_night: a.colour_at_night } : {}),
      ...(a.audio !== undefined ? { audio: a.audio } : {}),
      ...(a.priorities !== undefined ? { priorities: a.priorities } : {}),
    },
    catalogue,
    ctx,
  ).suggested_system;
}

/** Build or check a CCTV package. */
export function evaluate(req: EvaluateRequest, catalogue: Part[], ctx: EngineContext): BuildResult {
  return { ...build(req, catalogue, ctx), suggested_system: suggestedSystem(req, catalogue, ctx) };
}

function build(
  req: EvaluateRequest,
  catalogue: Part[],
  ctx: EngineContext,
): Omit<BuildResult, "suggested_system"> {
  const a = resolveAnswers(req.answers, ctx.settings, ctx.installs);
  const s: State = {
    ctx,
    catalogue,
    byVariant: new Map(catalogue.map((p) => [p.variant_id, p])),
    lines: [],
    checks: [],
    swaps: [],
    missing: false,
  };
  const count = a.cameras.indoor + a.cameras.outdoor;
  if (count < 1 || count > 64) {
    check(
      s,
      "camera_count",
      "block",
      t("Choose between 1 and 64 cameras.", "১ থেকে ৬৪টি ক্যামেরা বেছে নিন।"),
    );
    s.missing = true;
  }
  if (count >= 1 && count <= 64) wishGaps(s, a);
  const cameras = count >= 1 && count <= 64 ? placeCameras(s, a, req.picks) : [];
  s.lines.push(...cameras);
  const owned = a.has_recorder;
  const recordedCount = cameras
    .filter((l) => !cellular(s.byVariant.get(l.variant_id)!))
    .reduce((n, l) => n + l.quantity, 0);
  if (owned && recordedCount) ownRecorder(s, a, recordedCount);
  const recorder =
    cameras.length && !s.missing && !owned ? placeRecorder(s, cameras, req.picks, a) : null;
  const storage = cameras.length && !owned ? storageFor(s, a, cameras, recorder, req.picks) : null;
  if (cameras.length) {
    cellularNote(s, cameras);
    placePoe(s, cameras, recorder, req.picks);
    placeAccessories(s, a, cameras);
    placeAddons(s, a);
  }
  if (cameras.length) {
    const kinds = new Set(cameras.map((l) => signalOf(s.byVariant.get(l.variant_id)!)));
    a.system = kinds.size > 1 ? "hybrid" : kinds.has("ip") ? "ip" : "analog";
  }
  const installation = placeInstallation(s, a, count);
  stockAcrossLines(s);
  marginGuard(s);
  priceChanges(s, req.seen_prices);
  const items = s.lines.reduce((n, l) => n + l.total, 0);
  const blocked = s.checks.some((c) => c.level === "block");
  const offer = ctx.settings.site_survey ?? { mode: "off" };
  const survey = {
    mode: offer.mode,
    // No fee is shown when installation is priced over the phone (owner, 16 Dec 2026).
    fee:
      offer.mode === "paid" &&
      typeof offer.fee === "number" &&
      ctx.settings.installation.pricing !== "phone"
        ? offer.fee
        : null,
  };
  return {
    builder: "cctv",
    status: s.missing ? "incomplete" : blocked ? "blocked" : "ok",
    answers: a,
    addon_offers: addonOffers(s),
    lines: s.lines,
    checks: s.checks,
    swaps: s.swaps,
    storage,
    installation,
    survey,
    totals: {
      currency: "BDT",
      items,
      installation: installation.amount,
      total: items + (installation.amount ?? 0),
    },
    actions: s.missing
      ? ["request_product", "ask_engineer"]
      : s.checks.some((c) => c.id === "margin" && c.level === "block")
        ? ["ask_engineer"]
        : installation.mode === "survey" && survey.mode !== "off"
          ? ["site_survey"]
          : [],
    quote: {
      priced_at: ctx.now,
      note: t(
        "Prices and stock are confirmed when you place the order.",
        "অর্ডার দেওয়ার সময় দাম ও স্টক নিশ্চিত করা হয়।",
      ),
    },
  };
}

/** Quick quote: three answers, the engine picks the rest (analog first, then IP). */
export function quickQuote(
  req: QuickQuoteRequest,
  catalogue: Part[],
  ctx: EngineContext,
): BuildResult {
  const n = Math.max(0, Math.floor(req.cameras ?? 0));
  const cameras =
    req.indoor !== undefined || req.outdoor !== undefined
      ? { indoor: req.indoor ?? 0, outdoor: req.outdoor ?? 0 }
      : req.mount === "indoor"
        ? { indoor: n, outdoor: 0 }
        : req.mount === "outdoor"
          ? { indoor: 0, outdoor: n }
          : { indoor: Math.floor(n / 2), outdoor: n - Math.floor(n / 2) };
  const wishes = {
    ...(req.has_recorder !== undefined ? { has_recorder: req.has_recorder } : {}),
    ...(req.recorder_channels !== undefined ? { recorder_channels: req.recorder_channels } : {}),
    ...(req.colour_at_night !== undefined ? { colour_at_night: req.colour_at_night } : {}),
    ...(req.audio !== undefined ? { audio: req.audio } : {}),
    ...(req.priorities !== undefined ? { priorities: req.priorities } : {}),
  };
  const tries: SystemType[] = ["analog", "ip"];
  let first: Omit<BuildResult, "suggested_system"> | null = null;
  for (const system of tries) {
    const result = build(
      { answers: { place: req.place, cameras, system, ...wishes } },
      catalogue,
      ctx,
    );
    // The same rule as `suggestedSystem`: the first system that builds is the suggested one.
    if (result.status === "ok") return { ...result, suggested_system: system };
    first ??= result;
  }
  return { ...first!, suggested_system: "analog" };
}

/** The options for one step, with disabled ones explained and the price difference. */
export function options(
  step: OptionStep,
  req: EvaluateRequest,
  catalogue: Part[],
  ctx: EngineContext,
): OptionsResult {
  const current = build(req, catalogue, ctx);
  const byVariant = new Map(catalogue.map((p) => [p.variant_id, p]));
  const cameraLines = current.lines.filter((l) => l.role === "camera");
  const count = current.answers.cameras.indoor + current.answers.cameras.outdoor;
  // What the recorder takes: every camera but the 4G ones (#1350).
  const recordedLines = cameraLines.filter((l) => !cellular(byVariant.get(l.variant_id)!));
  const recorded = recordedLines.reduce((n, l) => n + l.quantity, 0);
  const kinds = new Set(recordedLines.map((l) => signalOf(byVariant.get(l.variant_id)!)!));
  if ((step === "recorder" || step === "disk") && cameraLines.length && recorded === 0) {
    return { step, options: [], note: NO_RECORDER_NOTE };
  }
  const recorderLine = current.lines.find((l) => l.role === "recorder");
  const recorder = recorderLine ? byVariant.get(recorderLine.variant_id)! : null;
  const role: LineRole =
    step === "cameras"
      ? "camera"
      : step === "recorder"
        ? "recorder"
        : step === "disk"
          ? "disk"
          : "poe_switch";
  const currentTotal = current.lines
    .filter((l) => l.role === role)
    .reduce((n, l) => n + l.total, 0);
  const is =
    step === "cameras"
      ? isCamera
      : step === "recorder"
        ? isRecorder
        : step === "disk"
          ? isDisk
          : isPoeSwitch;
  const ip = cameraLines
    .filter((l) => connectionOf(byVariant.get(l.variant_id)!) === "poe")
    .reduce((n, l) => n + l.quantity, 0);
  const need = poeNeedW(ip, ctx.settings);
  // No single switch powers every camera (issue 1353): each switch is offered as the units of it
  // the package would take.
  const poe =
    step === "poe_switch" && ip
      ? poePlan(
          catalogue,
          ip,
          recorder,
          ctx.settings,
          streamMbps(cameraLines, byVariant, ctx.settings),
        )
      : null;
  const qtyOf = (p: Part) =>
    step === "cameras"
      ? Math.max(1, count)
      : poe?.multi
        ? (switchUnits(p, poe.rest, ctx.settings) ?? 1)
        : 1;

  // A recorder disk the recorder takes and the shop can sell: cards and desktop disks are then
  // not offered.
  const ratedDiskFits =
    step === "disk" &&
    catalogue.some(
      (p) =>
        isDisk(p) &&
        !notForRecorders(p) &&
        sellable(p, 1) &&
        (!recorder || num(p, "storage_tb")! <= num(recorder, "max_hdd_tb")!),
    );

  const why = (p: Part): L10n | undefined => {
    const qty = qtyOf(p);
    if (p.price === null) return t("Price on request", "দাম জানতে যোগাযোগ করুন");
    if (!sellable(p, qty))
      return p.stock === "out" ? t("Out of stock", "স্টকে নেই") : notEnough(p, qty);
    if (step === "recorder") {
      if (!recorderSignals(kinds).includes(signalOf(p)!))
        return t("Does not take these cameras", "এই ক্যামেরাগুলোর সঙ্গে চলে না");
      if (num(p, "channels")! < recorded)
        return t(
          `${num(p, "channels")} channels: you have ${recorded} cameras`,
          `${num(p, "channels")}টি চ্যানেল: আপনার ক্যামেরা ${recorded}টি`,
        );
    }
    if (step === "disk" && recorder && num(p, "storage_tb")! > num(recorder, "max_hdd_tb")!) {
      return t(
        `Too large for ${recorder.title} (up to ${num(recorder, "max_hdd_tb")} TB)`,
        `${recorder.title}-এর জন্য বড় (সর্বোচ্চ ${num(recorder, "max_hdd_tb")} TB)`,
      );
    }
    if (step === "disk" && notForRecorders(p) && ratedDiskFits) {
      return num(p, "storage_tb")! < CARD_TB
        ? t("A memory card: the recorder takes a hard disk", "মেমোরি কার্ড: রেকর্ডারে হার্ড ডিস্ক লাগে")
        : t("A desktop disk: not made for 24/7 recording", "ডেস্কটপ ডিস্ক: ২৪/৭ রেকর্ডিংয়ের জন্য নয়");
    }
    if (step === "poe_switch" && poe?.multi && switchUnits(p, poe.rest, ctx.settings) !== null) {
      return undefined;
    }
    if (step === "poe_switch" && ip) {
      if (num(p, "poe_ports")! < ip)
        return t(
          `${num(p, "poe_ports")} PoE ports: you have ${ip} IP cameras`,
          `${num(p, "poe_ports")}টি PoE পোর্ট: আপনার IP ক্যামেরা ${ip}টি`,
        );
      if (num(p, "poe_budget_w")! < need)
        return t(
          `${num(p, "poe_budget_w")} W: ${need} W needed`,
          `${num(p, "poe_budget_w")} W: দরকার ${need} W`,
        );
    }
    return undefined;
  };

  // Cameras (#1376): only the chosen system's cameras, never one without a price, best first by
  // the shopper's priorities (the list shows the top few, then "Show all").
  const system = req.answers.system ?? current.answers.system;
  const signals: Signal[] =
    system === "ip" ? ["ip"] : system === "hybrid" ? ["hd_analog", "ip"] : ["hd_analog"];
  const parts =
    step === "cameras"
      ? catalogue
          .filter((p) => is(p) && p.price !== null && signals.includes(signalOf(p)!))
          .sort(byPriorities(current.answers.priorities))
      : catalogue.filter(is);

  // Suggested (#1338): the recorder one size up when the engine's own recorder (the customer's
  // recorder pick left out) is full on day one; the first disk recommended for the days asked.
  const suggestion = ((): { id: string; reason?: L10n } | null => {
    if (step === "disk") {
      const best = current.storage?.disks.find((d) => d.label === "recommended");
      return best ? { id: best.variant_id } : null;
    }
    if (step !== "recorder") return null;
    const rest = { ...req.picks };
    delete rest.recorder;
    const auto = req.picks?.recorder ? build({ ...req, picks: rest }, catalogue, ctx) : current;
    const fix = auto.checks.find((c) => c.id === "channels_full")?.fix;
    const from = auto.lines.find((l) => l.role === "recorder");
    const up = fix ? byVariant.get(fix.variant_id) : undefined;
    if (!fix || !from || !up) return null;
    const ch = num(byVariant.get(from.variant_id)!, "channels")!;
    const more = num(up, "channels")!;
    const diff = fix.price_difference;
    const cost =
      diff > 0
        ? t(`costs ${taka(diff)} more today`, `আজ ${taka(diff)} বেশি`)
        : diff < 0
          ? t(`costs ${taka(diff)} less today`, `আজ ${taka(diff)} কম`)
          : t("costs the same today", "আজ একই দাম");
    return {
      id: fix.variant_id,
      reason: t(
        `Why upgrade? Adding camera ${ch + 1} later to a ${ch}-channel recorder means buying a new recorder. The ${more}-channel ${cost.en}.`,
        `কেন বড়টি? ${ch}-চ্যানেল রেকর্ডারে পরে ${ch + 1}তম ক্যামেরা যোগ করতে নতুন রেকর্ডার কিনতে হবে। ${more}-চ্যানেলেরটির দাম ${cost.bn}।`,
      ),
    };
  })();

  // Cameras by group (#1344): each camera under the groups it suits, priced and stock-checked for
  // that group's count, with the group's badges (rules: `OptionBadge`).
  const groupCost = (m: Mount) => {
    const mounted = cameraLines.filter((l) => l.mount === m);
    if (mounted.length) return mounted.reduce((n, l) => n + l.total, 0);
    // One line for both groups (an older pick, or one model for both): this group's share.
    const shared = cameraLines.filter((l) => !l.mount);
    const all = shared.reduce((n, l) => n + l.quantity, 0);
    const cost = shared.reduce((n, l) => n + l.total, 0);
    return all ? Math.round((cost * current.answers.cameras[m]) / all) : 0;
  };
  // Units of a camera the other group already holds: chosen for this group too, the stock must
  // cover both (else the package is blocked on stock).
  const heldByOther = (p: Part, m: Mount) => {
    const other: Mount = m === "indoor" ? "outdoor" : "indoor";
    const own = cameraLines.filter((l) => l.variant_id === p.variant_id);
    const mounted = own.filter((l) => l.mount === other).reduce((n, l) => n + l.quantity, 0);
    const shared = cameraLines.filter((l) => !l.mount);
    const sharedAll = shared.reduce((n, l) => n + l.quantity, 0);
    const mine = own.filter((l) => !l.mount).reduce((n, l) => n + l.quantity, 0);
    // An unmounted line covers both groups: the other group's share of it.
    return (
      mounted + (sharedAll ? Math.round((mine * current.answers.cameras[other]) / sharedAll) : 0)
    );
  };
  const fitsGroup = (p: Part, m: Mount, n: number) => sellable(p, n + heldByOther(p, m));
  const signal: Signal = (req.answers.system ?? "analog") === "ip" ? "ip" : "hd_analog";
  const groups =
    step === "cameras"
      ? MOUNTS.filter((m) => current.answers.cameras[m] > 0).map((m) => {
          const n = current.answers.cameras[m];
          const choosable = parts.filter((p) => mountOk(p, m) && fitsGroup(p, m, n));
          const badges = new Map<string, OptionBadge>();
          const give = (badge: OptionBadge, p: Part | null | undefined) => {
            if (p && !badges.has(p.variant_id)) badges.set(p.variant_id, badge);
          };
          const best = chooseCamera(catalogue, current.answers, signal, m, n, (p) =>
            heldByOther(p, m),
          );
          give("best_match", best && choosable.includes(best) ? best : null);
          const perMp = (p: Part) => p.price! / num(p, "resolution_mp")!;
          give(
            "best_value",
            choosable
              .filter((p) => (num(p, "resolution_mp") ?? 0) > 0)
              .sort((x, y) => perMp(x) - perMp(y) || x.price! - y.price!)[0],
          );
          give("lowest_price", cheapest(choosable));
          return { m, n, cost: groupCost(m), badges };
        })
      : [];
  const mountsOf = (p: Part): Option["mounts"] => {
    const out: Partial<Record<Mount, OptionMount>> = {};
    for (const g of groups) {
      if (!mountOk(p, g.m)) continue;
      const reason =
        p.price === null
          ? t("Price on request", "দাম জানতে যোগাযোগ করুন")
          : fitsGroup(p, g.m, g.n)
            ? undefined
            : p.stock === "out"
              ? t("Out of stock", "স্টকে নেই")
              : notEnough(p, g.n + heldByOther(p, g.m));
      const badge = g.badges.get(p.variant_id);
      out[g.m] = {
        price_difference: p.price === null ? null : costOf(p, g.n) - g.cost,
        ...(reason ? { disabled_reason: reason } : {}),
        ...(badge ? { badge } : {}),
      };
    }
    return out;
  };

  const list: Option[] = parts
    .map((p) => {
      const reason = why(p);
      const qty = qtyOf(p);
      const attributes = Object.fromEntries(
        Object.entries(p.attributes).filter(
          ([, v]) => typeof v === "string" || typeof v === "number" || typeof v === "boolean",
        ),
      ) as Record<string, string | number | boolean>;
      return {
        product_id: p.product_id,
        variant_id: p.variant_id,
        title: p.title,
        path: p.path,
        thumbnail: p.thumbnail,
        brand: p.brand,
        price: p.price,
        stock: p.stock,
        disabled: reason !== undefined,
        ...(reason ? { disabled_reason: reason } : {}),
        attributes,
        price_difference: p.price === null ? null : costOf(p, qty) - currentTotal,
        ...(step === "poe_switch" && qty > 1 ? { quantity: qty } : {}),
        ...(step === "cameras"
          ? {
              mounts: mountsOf(p),
              units_sold:
                p.units_sold != null && p.units_sold >= UNITS_SOLD_MIN ? p.units_sold : null,
            }
          : {}),
        ...(suggestion?.id === p.variant_id
          ? {
              suggested: true as const,
              ...(suggestion.reason ? { suggested_reason: suggestion.reason } : {}),
            }
          : {}),
      };
    })
    // Choosable first. Cameras keep their priority order; others: cheapest first, price on
    // request last among equals.
    .sort(
      (x, y) =>
        Number(x.disabled) - Number(y.disabled) ||
        (step === "cameras" ? 0 : (x.price ?? Infinity) - (y.price ?? Infinity)),
    );
  return { step, options: list };
}

/** Only 4G cameras: the recorder and disk steps have nothing to choose (#1350). */
export const NO_RECORDER_NOTE = t(
  "4G cameras record to their own card or the cloud; no recorder needed.",
  "4G ক্যামেরা নিজের কার্ড বা ক্লাউডে রেকর্ড করে; রেকর্ডার লাগবে না।",
);
