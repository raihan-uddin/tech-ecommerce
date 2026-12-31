import type {
  Addon,
  BuildResult,
  CameraPick,
  CctvAnswers,
  Check,
  Option,
  Picks,
  Place,
  Priority,
} from "@technova/clients/builder";
import { formatPrice } from "@technova/ui";

// CCTV Package Builder state in the browser (issues 582, 578; docs/package-builder-spec.md §1-2):
// the customer's answers and picks, kept in the URL (`?p=`) and in localStorage so a refresh or a
// shared link keeps them. Prices are never kept here: every change asks the server again.

export const PLACES: readonly Place[] = ["home", "shop", "office", "factory"];
/** Cameras each place usually needs (Quick quote Q1, P-00): shown under the place's name. */
export const PLACE_RANGE: Record<Place, string> = {
  home: "2–6",
  shop: "4–8",
  office: "8–16",
  factory: "16+",
  warehouse: "16+",
  other: "",
};

/**
 * The cameras a place starts with (indoor / outdoor), inside its range above. Home, shop and
 * office match the ready-made packages (packages.ts); factory and warehouse start at 16.
 */
export const PLACE_CAMERAS: Record<Place, { indoor: number; outdoor: number }> = {
  home: { indoor: 2, outdoor: 2 },
  shop: { indoor: 3, outdoor: 1 },
  office: { indoor: 6, outdoor: 2 },
  factory: { indoor: 8, outdoor: 8 },
  warehouse: { indoor: 8, outdoor: 8 },
  other: { indoor: 2, outdoor: 2 },
};

/**
 * A new place, with that place's starting cameras while the customer still has the old place's
 * starting count (a count they changed is kept). New cameras drop the camera pick.
 */
export function withPlace(state: BuilderState, place: Place): BuilderState {
  const { answers } = state;
  if (answers.place === place) return state;
  const from = PLACE_CAMERAS[answers.place];
  const untouched =
    answers.cameras.indoor === from.indoor && answers.cameras.outdoor === from.outdoor;
  if (!untouched) return { ...state, answers: { ...answers, place } };
  const picks = { ...state.picks };
  delete picks.cameras;
  return { ...state, picks, answers: { ...answers, place, cameras: { ...PLACE_CAMERAS[place] } } };
}

/** The spots of Quick quote Q2 (P-00) and whether a camera there sits indoors or outdoors. */
export const SPOTS = [
  ["main_gate", "outdoor"],
  ["front_door", "outdoor"],
  ["parking", "outdoor"],
  ["living_room", "indoor"],
  ["stairs", "indoor"],
  ["roof", "outdoor"],
  ["kitchen", "indoor"],
  ["cash", "indoor"],
] as const;
export type Spot = (typeof SPOTS)[number][0];
/** What P-00 has ticked to start: four spots, the usual home kit. */
export const DEFAULT_SPOTS: readonly Spot[] = ["main_gate", "front_door", "parking", "living_room"];

/** Most cameras the builder plans (spec: above this a site survey). */
export const MAX_CAMERAS = 64;
/** Days of recording a customer can ask for on the Storage step (P-03, #1339; default 30, settings). */
export const TARGET_DAYS: readonly number[] = [7, 15, 30, 60];
/** Channel sizes a customer can say their own recorder has. */
export const RECORDER_CHANNELS: readonly number[] = [4, 8, 16, 32];
/** "What matters most" (P-02), in the order the customer taps them. */
export const PRIORITIES: readonly Priority[] = ["budget", "quality", "brand_match"];
/** Most PVC conduit one package may ask for, metres. */
export const MAX_CONDUIT_M = 1000;
/** Cable length per camera bounds and step (step 6, issue 1340), metres. */
export const CABLE_M_MIN = 5;
export const CABLE_M_MAX = 100;
export const CABLE_M_STEP = 5;

/** Cameras indoors and outdoors from the ticked spots plus any extra places. */
export function spotCounts(
  spots: readonly Spot[],
  extra: { indoor: number; outdoor: number } = { indoor: 0, outdoor: 0 },
) {
  const where = new Map<string, "indoor" | "outdoor">(SPOTS);
  const indoor = spots.filter((s) => where.get(s) === "indoor").length + extra.indoor;
  const outdoor = spots.filter((s) => where.get(s) === "outdoor").length + extra.outdoor;
  return { indoor, outdoor, total: indoor + outdoor };
}

/** Budget choices of Quick quote Q3: a ceiling in taka, or none. */
export const BUDGETS = [20_000, 30_000, null] as const;
export type Budget = (typeof BUDGETS)[number];

/**
 * How the parts (items only: installation is priced by phone) stand against the chosen budget: `within`, `over` (the engine already picked the
 * cheapest in-stock parts, so the page says that instead of a smaller package), or `none`.
 */
export function budgetStatus(parts: number, budget: Budget): "within" | "over" | "none" {
  if (budget === null) return "none";
  return parts <= budget ? "within" : "over";
}

// ---- Full builder ----------------------------------------------------------------------------

export interface BuilderState {
  answers: CctvAnswers;
  picks: Picks;
  /** 1-7: Place, System, Cameras, Recorder, Storage, Accessories, Review (P-02 stepper). */
  step: number;
  /**
   * The cart package this state edits ("Edit in builder", issue 594): adding the package then
   * replaces it in the cart instead of adding a second one.
   */
  replace?: string;
}

// System comes before Cameras (#1376, owner 17 Dec): the camera list then shows only the
// chosen system's cameras, and a camera pick is never dropped by a later system change.
export const STEPS = [
  "place",
  "system",
  "cameras",
  "recorder",
  "storage",
  "accessories",
  "review",
] as const;
export type StepId = (typeof STEPS)[number];

export const DEFAULT_STATE: BuilderState = {
  answers: { place: "home", cameras: { indoor: 2, outdoor: 2 } }, // PLACE_CAMERAS.home
  picks: {},
  step: 1,
};

export const PLACE_SET = new Set<string>([
  "home",
  "shop",
  "office",
  "factory",
  "warehouse",
  "other",
]);
export const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** A cart package id (backend `PACKAGE_ID`). */
export const PACKAGE_ID = /^pkg_[a-f0-9]{8,32}$/;
const count = (v: unknown) =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= MAX_CAMERAS ? v : null;

function pick(v: unknown): { variant_id: string; quantity: number } | null {
  const p = (v ?? {}) as Record<string, unknown>;
  const q = p.quantity;
  return typeof p.variant_id === "string" &&
    SAFE_ID.test(p.variant_id) &&
    typeof q === "number" &&
    Number.isInteger(q) &&
    q > 0 &&
    q <= 999
    ? { variant_id: p.variant_id, quantity: q }
    : null;
}

/**
 * A saved or shared state, checked field by field: anything unknown or out of range is left out
 * (the engine fills it), so a hand-edited link can never send the server something odd.
 */
export function parseState(raw: unknown): BuilderState {
  const s = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const a = (s.answers && typeof s.answers === "object" ? s.answers : {}) as Record<
    string,
    unknown
  >;
  const cams = (a.cameras ?? {}) as Record<string, unknown>;
  const indoor = count(cams.indoor);
  const outdoor = count(cams.outdoor);
  const answers: CctvAnswers = {
    place: typeof a.place === "string" && PLACE_SET.has(a.place) ? (a.place as Place) : "home",
    cameras:
      indoor !== null && outdoor !== null && indoor + outdoor <= MAX_CAMERAS
        ? { indoor, outdoor }
        : DEFAULT_STATE.answers.cameras,
  };
  if (a.system === "analog" || a.system === "ip" || a.system === "hybrid")
    answers.system = a.system;
  if (a.recording === "continuous" || a.recording === "motion") answers.recording = a.recording;
  const days = a.target_days;
  if (typeof days === "number" && TARGET_DAYS.includes(days)) answers.target_days = days;
  if (a.analog_cable === "cat6" || a.analog_cable === "coax") answers.analog_cable = a.analog_cable;
  const cableM = a.cable_m_per_camera;
  if (
    typeof cableM === "number" &&
    Number.isInteger(cableM) &&
    cableM >= CABLE_M_MIN &&
    cableM <= CABLE_M_MAX
  ) {
    answers.cable_m_per_camera = cableM;
  }
  if (a.has_recorder === true) {
    answers.has_recorder = true;
    const ch = a.recorder_channels;
    if (typeof ch === "number" && RECORDER_CHANNELS.includes(ch)) answers.recorder_channels = ch;
  }
  if (Array.isArray(a.addons)) {
    // Step 6 add-ons (#1341): known ones only, each once.
    const list = [...new Set(a.addons.filter((x): x is Addon => x === "rack" || x === "monitor"))];
    if (list.length) answers.addons = list;
  }
  if (a.colour_at_night === true) answers.colour_at_night = true;
  if (a.audio === true) answers.audio = true;
  if (Array.isArray(a.priorities)) {
    const list = [
      ...new Set(a.priorities.filter((x): x is Priority => PRIORITIES.includes(x as Priority))),
    ];
    if (list.length) answers.priorities = list;
  }
  const inst = (
    a.installation && typeof a.installation === "object" ? a.installation : null
  ) as Record<string, unknown> | null;
  if (inst && (inst.choice === "install" || inst.choice === "self")) {
    const above = inst.cameras_above_15ft;
    const conduit = inst.conduit_m;
    answers.installation = {
      choice: inst.choice,
      ...(inst.outside_dhaka === true ? { outside_dhaka: true } : {}),
      ...(typeof above === "number" && Number.isInteger(above) && above > 0 && above <= MAX_CAMERAS
        ? { cameras_above_15ft: above }
        : {}),
      ...(typeof conduit === "number" &&
      Number.isInteger(conduit) &&
      conduit > 0 &&
      conduit <= MAX_CONDUIT_M
        ? { conduit_m: conduit }
        : {}),
    };
  }
  const p = (s.picks && typeof s.picks === "object" ? s.picks : {}) as Record<string, unknown>;
  const picks: Picks = {};
  if (Array.isArray(p.cameras)) {
    // A camera pick may name its group (#1344).
    const list = p.cameras
      .map((c: unknown): CameraPick | null => {
        const one = pick(c);
        const mount = (c as { mount?: unknown } | null)?.mount;
        return one && (mount === "indoor" || mount === "outdoor") ? { ...one, mount } : one;
      })
      .filter((x): x is NonNullable<typeof x> => !!x);
    if (list.length) picks.cameras = list;
  }
  for (const role of ["recorder", "disk"] as const) {
    const one = pick(p[role]);
    if (one) picks[role] = one;
  }
  if (p.poe_switch === null) picks.poe_switch = null;
  else {
    const one = pick(p.poe_switch);
    if (one) picks.poe_switch = one;
  }
  const step = typeof s.step === "number" && s.step >= 1 && s.step <= STEPS.length ? s.step : 1;
  const replace = typeof s.replace === "string" && PACKAGE_ID.test(s.replace) ? s.replace : null;
  return { answers, picks, step: Math.floor(step), ...(replace ? { replace } : {}) };
}

/** URL-safe base64 of a value's JSON: what every builder's `?p=` holds. */
export function encodeLink(value: object): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** What a `?p=` value holds, unchecked; null when it is missing or not ours. */
export function decodeLink(value: string | null | undefined): unknown {
  if (!value || value.length > 4000) return null;
  try {
    const bin = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    return null;
  }
}

/** The `?p=` value for a state. */
export const encodeState = (state: BuilderState) => encodeLink(state);

/** The state in a `?p=` value; the default state when it is missing or not ours. */
export function decodeState(value: string | null | undefined): BuilderState {
  const raw = decodeLink(value);
  return raw === null ? DEFAULT_STATE : parseState(raw);
}

/**
 * Camera and recorder list filters (#1376): resolution band, brand, colour at night (cameras),
 * channel count (recorders).
 */
export interface CameraFilters {
  mp: "low" | "4" | "high" | null;
  brand: string | null;
  night: boolean;
  channels: number | null;
}
export const NO_CAMERA_FILTERS: CameraFilters = {
  mp: null,
  brand: null,
  night: false,
  channels: null,
};
/** How many cameras (or recorders) show before "Show all" (#1376). */
export const CAMERAS_SHOWN = 8;

const mpBand = (o: Option): CameraFilters["mp"] => {
  const mp = Number(o.attributes.resolution_mp);
  if (!Number.isFinite(mp) || mp <= 0) return null;
  return mp < 4 ? "low" : mp < 5 ? "4" : "high";
};

/**
 * The cameras to show: those matching the filters, the first few unless `all`, in the API's
 * order (best first). The current pick always shows, even when filtered out or further down.
 */
export function cameraView(
  list: readonly Option[],
  f: CameraFilters,
  current: string | null,
  all: boolean,
): { shown: Option[]; matching: number } {
  const match = list.filter(
    (o) =>
      (f.mp === null || mpBand(o) === f.mp) &&
      (f.brand === null || o.brand === f.brand) &&
      (!f.night || o.attributes.night_colour === true) &&
      (f.channels === null || Number(o.attributes.channels) === f.channels),
  );
  const shown = all ? [...match] : match.slice(0, CAMERAS_SHOWN);
  const picked = current ? list.find((o) => o.variant_id === current) : undefined;
  if (picked && !shown.includes(picked)) shown.unshift(picked);
  return { shown, matching: match.length };
}

/** The filter chips worth showing for this list: bands and brands present, most cameras first. */
export interface FilterChoices {
  mp: NonNullable<CameraFilters["mp"]>[];
  brands: string[];
  night: boolean;
  channels: number[];
}

function topBrands(list: readonly Option[]): string[] {
  const count = new Map<string, number>();
  for (const o of list) if (o.brand) count.set(o.brand, (count.get(o.brand) ?? 0) + 1);
  return [...count.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 6)
    .map(([b]) => b);
}

export function cameraFilterChoices(list: readonly Option[]): FilterChoices {
  const bands = new Set(list.map(mpBand));
  return {
    mp: (["low", "4", "high"] as const).filter((b) => bands.has(b)),
    brands: topBrands(list),
    night: list.some((o) => o.attributes.night_colour === true),
    channels: [],
  };
}

/** Recorder chips: the channel counts and brands in the list (choosable ones count too). */
export function recorderFilterChoices(list: readonly Option[]): FilterChoices {
  const channels = new Set<number>();
  for (const o of list) {
    const n = Number(o.attributes.channels);
    if (Number.isInteger(n) && n > 0) channels.add(n);
  }
  return {
    mp: [],
    brands: topBrands(list),
    night: false,
    channels: [...channels].sort((a, b) => a - b),
  };
}

/** Lines sold by the metre (cable, conduit): shown as "125 m", never as "125 ×" (#1377). */
export const byMetre = (role: string) => role === "cable" || role === "conduit";

/** The answers the steps tick or show that the shopper set themselves (the rest the engine fills). */
const CHOSEN = [
  "system",
  "recording",
  "target_days",
  "analog_cable",
  "cable_m_per_camera",
] as const;

/**
 * The shopper's own choices among those answers, to lay over a result that was priced for older
 * answers (a new price pending or failed), so a step never ticks the old choice.
 */
export function chosenAnswers(
  answers: CctvAnswers,
): Partial<Pick<BuildResult["answers"], (typeof CHOSEN)[number]>> {
  return Object.fromEntries(
    CHOSEN.filter((k) => answers[k] !== undefined).map((k) => [k, answers[k]]),
  );
}

/** The unit prices the customer saw, for `seen_prices` when the package is asked again. */
export function seenPrices(result: BuildResult | null): Record<string, number> | undefined {
  if (!result?.lines.length) return undefined;
  return Object.fromEntries(result.lines.map((l) => [l.variant_id, l.unit_price]));
}

/**
 * The checks a customer sees: never the margin guard (staff only, #560), `ok` ticks after the
 * warnings and blocks so problems come first.
 */
export function customerChecks(checks: readonly Check[]): Check[] {
  const rank = { block: 0, warn: 1, ok: 2 } as const;
  return checks
    .filter((c) => c.id !== "margin")
    .map((c, i) => ({ c, i }))
    .sort((x, y) => rank[x.c.level] - rank[y.c.level] || x.i - y.i)
    .map((x) => x.c);
}

/** Apply a check's fix to the picks (one tap: "Switch to 8-channel"). */
export function applyFix(picks: Picks, fix: NonNullable<Check["fix"]>): Picks {
  // Several PoE switches (issue 1353) carry their units.
  const one = { variant_id: fix.variant_id, quantity: fix.quantity ?? 1 };
  if (fix.role === "recorder") return { ...picks, recorder: one };
  if (fix.role === "disk") return { ...picks, disk: one };
  if (fix.role === "poe_switch") return { ...picks, poe_switch: one };
  // Accessories and cameras are the engine's to size: asking again with no pick takes the fix.
  return picks;
}

/** "+৳1,200" / "−৳300" / "Same price": the change to the package total (from the API). */
export function priceDifference(diff: number, same: string): string {
  if (!diff) return same;
  return `${diff > 0 ? "+" : "−"}${formatPrice(Math.abs(diff))}`;
}

/** Tap a priority: added at the end (least important so far), or taken out. */
export function togglePriority(list: readonly Priority[], p: Priority): Priority[] {
  return list.includes(p) ? list.filter((x) => x !== p) : [...list, p];
}
