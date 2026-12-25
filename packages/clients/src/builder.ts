/**
 * CCTV Package Builder: the API contract (issues 551, 554, 557, 560; docs/package-builder-spec.md
 * §2, docs/sprints/package-builder-plan.md). Shared by the backend (which answers), the
 * storefront (which asks) and the admin (Builder rules, B15). Types only in this first part;
 * the engine functions follow in the same module. Type imports only: the backend loads this file at
 * runtime with Node's type stripping.
 *
 * Endpoints (Store API, publishable key; 404 while `features.packageBuilder` is off):
 *
 * | Call | Route | Body / query | Answer |
 * |---|---|---|---|
 * | Quick quote (3 questions) | `POST /store/builder/cctv/quick-quote` | `QuickQuoteRequest` | `BuildResult` |
 * | Several Quick quotes (the hub's ready-made packages) | `POST /store/builder/cctv/quick-quotes` | `{ requests: QuickQuoteRequest[] }` (1–4) | `{ results: BuildResult[] }`, in the order asked |
 * | Build a package (engine picks everything) | `POST /store/builder/cctv/evaluate` | `EvaluateRequest` without `picks` | `BuildResult` |
 * | Check a package (customer's picks) | `POST /store/builder/cctv/evaluate` | `EvaluateRequest` with `picks` | `BuildResult` |
 * | Options for one step | `GET /store/builder/cctv/options/:step` | `?answers=<JSON CctvAnswers>&picks=<JSON Picks>` | `OptionsResult` |
 *
 * Rules every answer keeps (spec §2):
 * - Prices, stock and totals are worked out on the server from today's store prices and stock;
 *   nothing priced by the client is trusted. Amounts are whole taka (BDT).
 * - The engine never picks an out-of-stock part, nor a part whose builder values (signal,
 *   channels, bays, …) are missing: a product without a value a rule needs is not offered.
 * - When the engine replaces a part (out of stock, too few channels, …) the answer has a `Swap`
 *   saying why. A customer pick that breaks a rule is kept and gets a `block` check with a fix.
 * - `totals.total` = Σ `lines[].total` + installation (when priced).
 * - Recording days are estimates and are always labelled so.
 */

import type { SecuritySettings } from "./builder-security.ts";

/** EN + বাংলা text (Bangla may be empty until translated: show English then). */
export type L10n = { en: string; bn: string };

/** Builders the engine knows. Only CCTV in phase A. */
export type BuilderType = "cctv";

// ---------------------------------------------------------------------------------------------
// Answers (what the customer tells us) and picks (what the customer chose)
// ---------------------------------------------------------------------------------------------

/** Where the cameras go (step P-02a); sets the default cable length per camera (settings). */
export type Place = "home" | "shop" | "office" | "factory" | "warehouse" | "other";

/**
 * The camera system (step P-02b). `analog` = HD analog (HDCVI/AHD/TVI) to an XVR/DVR; `ip` = IP
 * cameras to an NVR; `hybrid` = both kinds to a hybrid XVR. Wi-Fi and 4G cameras (attribute
 * `connection`, #1350) are IP cameras the customer chooses: the engine never picks them itself.
 */
export type SystemType = "analog" | "ip" | "hybrid";

/** How the recorder records: all day, or on motion (≈ 3× the days, settings). */
export type RecordingMode = "continuous" | "motion";

/** Analog cameras over network cable (one video balun pair each) or over coax (no balun). */
export type AnalogCable = "cat6" | "coax";

export interface InstallationAnswer {
  /** `self` = "Delivery only, I'll install myself": no installation line. */
  choice: "install" | "self";
  /** Outside Dhaka: travel is quoted separately (a `warn` check, no amount). */
  outside_dhaka?: boolean;
  /** Cameras mounted above 15 ft (extra per camera, settings). */
  cameras_above_15ft?: number;
  /** PVC conduit in metres (priced from the conduit product in settings). */
  conduit_m?: number;
}

export interface CctvAnswers {
  place: Place;
  /** How many cameras go indoors and outdoors (0–64 in total). */
  cameras: { indoor: number; outdoor: number };
  /** Default: `analog` when every chosen camera is HD analog, else what the picks need. */
  system?: SystemType;
  /** Wanted resolution in MP (2, 4, 5, 8 …); default: the cheapest in-stock camera. */
  resolution_mp?: number;
  /** Default `continuous`. */
  recording?: RecordingMode;
  /** Days of recording wanted; default 30 (settings `target_days`). */
  target_days?: number;
  /** Analog only. Default `cat6`. */
  analog_cable?: AnalogCable;
  /** Cable per camera in metres; default from `place` (settings). */
  cable_m_per_camera?: number;
  /** Default: install (when the shop installs, `features.installation`), else none. */
  installation?: InstallationAnswer;
  /**
   * The customer already owns a recorder: no recorder and no disk line, no storage estimate.
   * `recorder_channels`, when given, is checked against the cameras (else not checked).
   */
  has_recorder?: boolean;
  recorder_channels?: number;
  /**
   * Camera wishes, met only from the cameras' own attributes (`night_colour`, `audio`): a camera
   * without the value is not chosen for it. When no camera has the attribute at all, a `warn`
   * check (`preference`) says the wish could not be applied; nothing is guessed.
   */
  colour_at_night?: boolean;
  audio?: boolean;
  /**
   * Optional add-ons the customer asked for on step 6 (#1341): a server rack, a monitor. One
   * each, from the products staff chose in Builder rules; never added unasked.
   */
  addons?: Addon[];
  /**
   * "What matters most" (P-02), most important first: breaks ties between parts that all fit.
   * `budget` = cheapest; `quality` = higher resolution; `brand_match` = the recorder of the
   * cameras' brand. Default: budget only.
   */
  priorities?: Priority[];
}

export type Priority = "budget" | "quality" | "brand_match";

/** Step 6 optional add-ons (#1341, P-02d). */
export type Addon = "rack" | "monitor";
export const ADDONS: readonly Addon[] = ["rack", "monitor"];

/** `CctvAnswers` with every default filled in, as the engine used them. */
export type ResolvedAnswers = Required<Omit<CctvAnswers, "resolution_mp" | "recorder_channels">> & {
  resolution_mp: number | null;
  recorder_channels: number | null;
};

/** One chosen product: a variant id and how many. */
export interface Pick {
  variant_id: string;
  quantity: number;
}

/**
 * The customer's own choices. Any role left out is filled by the engine; `null` for an optional
 * role means "none" (for example no PoE switch because the NVR has PoE ports).
 */
/** Where a camera goes (#1344): the indoor and outdoor groups of the Cameras step. */
export type Mount = "indoor" | "outdoor";

/**
 * A camera pick. With `mount` (the Cameras step's groups, #1344) it is that group's camera and its
 * quantity must equal that group's count; a group with no pick is the engine's. Without `mount`
 * (older links and carts) one list covers every camera.
 */
export interface CameraPick extends Pick {
  mount?: Mount;
}

export interface Picks {
  /**
   * Cameras; the total quantity must equal `answers.cameras.indoor + outdoor`. Either every pick
   * has a `mount` or none has (a mix is read as none).
   */
  cameras?: CameraPick[];
  recorder?: Pick;
  disk?: Pick;
  poe_switch?: Pick | null;
}

// ---------------------------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------------------------

/** Quick quote (P-00 / PM-03): three questions, one complete package. */
export interface QuickQuoteRequest {
  place: Place;
  /** Old form: a count and where they go (`both` = split half and half). */
  cameras?: number;
  mount?: "indoor" | "outdoor" | "both";
  /** Exact split (P-00 spot picker); wins over `cameras`/`mount`. 1–64 in total. */
  indoor?: number;
  outdoor?: number;
  /** As in `CctvAnswers`. */
  has_recorder?: boolean;
  recorder_channels?: number;
  colour_at_night?: boolean;
  audio?: boolean;
  priorities?: Priority[];
  /** Bangla or English texts are both always returned; this only orders nothing. Optional. */
  locale?: "en" | "bn";
}

export interface EvaluateRequest {
  answers: CctvAnswers;
  picks?: Picks;
  /**
   * Re-evaluating a package the customer has seen: the unit price shown per variant id. A line
   * whose price changed since then gets a `price_changed` warning with the old and new price.
   */
  seen_prices?: Record<string, number>;
}

/** Steps that have options to choose from. */
export type OptionStep = "cameras" | "recorder" | "disk" | "poe_switch";

// ---------------------------------------------------------------------------------------------
// Answers from the engine
// ---------------------------------------------------------------------------------------------

/** What a line is for. Accessories are added by the engine only. */
export type LineRole =
  | "camera"
  | "recorder"
  | "disk"
  | "poe_switch"
  | "balun"
  | "power_adapter"
  | "cable"
  | "conduit"
  /** Optional add-ons the customer asked for (#1341). */
  | "rack"
  | "monitor";

export interface Line {
  role: LineRole;
  product_id: string;
  variant_id: string;
  title: string;
  /** Product page path, locale-free ("/{handle}"). */
  path: string;
  thumbnail: string | null;
  sku: string | null;
  quantity: number;
  /** Today's price per unit (cable: per metre), whole taka. */
  unit_price: number;
  /** quantity × unit_price. */
  total: number;
  /** true = added or chosen by the engine; false = the customer's pick. */
  auto: boolean;
  /** Why the engine added it ("One balun pair per analog camera over Cat6"). */
  reason?: L10n;
  /** Cameras: the group this line is for (#1344); absent when one line covers both groups. */
  mount?: Mount;
}

export type CheckLevel = "ok" | "warn" | "block";

/** A ready fix the storefront can apply with one tap ("Switch to 8-channel: +৳700"). */
export interface Fix {
  role: LineRole;
  variant_id: string;
  title: string;
  /** Change to the package total, whole taka (positive = more expensive). */
  price_difference: number;
  label: L10n;
  /** Units of the part (several PoE switches, issue 1353); absent = 1. */
  quantity?: number;
}

/**
 * One rule's verdict. `block` stops checkout; `warn` is shown but allowed; `ok` is shown as a
 * tick in the compatibility panel. Stable ids so the UI can place them: see `CheckId`.
 */
export interface Check {
  id: CheckId;
  level: CheckLevel;
  message: L10n;
  fix?: Fix;
  /**
   * `missing_part` only: builder values missing from products that would otherwise be
   * candidates (key → how many products lack it), so the data gaps are visible.
   */
  missing_data?: { key: string; products: number }[];
  /** `price_changed` only: the price the customer saw and today's. */
  price_change?: { variant_id: string; from: number; to: number };
}

/**
 * Builder number attributes with a fixed set of values (issue 1518). One rule for the catalogue
 * import, attribute fixes and the admin attribute editor (the server refuses anything else).
 * `uplink_ports` counts copper or combo uplinks only: a pure SFP (fibre) port does not chain a
 * switch with a patch cable.
 */
export const BUILDER_NUMBER_RULES: Record<
  string,
  { allowed: (n: number) => boolean; hint: string }
> = {
  uplink_ports: {
    allowed: (n) => Number.isInteger(n) && n >= 0 && n <= 8,
    hint: "a whole number from 0 to 8",
  },
  uplink_speed_mbps: {
    allowed: (n) => [100, 1000, 2500, 10000].includes(n),
    hint: "100, 1000, 2500 or 10000",
  },
};

/** Whether `n` is a valid value of builder number attribute `key` (no rule: any number). */
export const builderNumberAllowed = (key: string, n: number) =>
  BUILDER_NUMBER_RULES[key]?.allowed(n) ?? true;

/**
 * Builder attributes a product of a role can have even when its category does not list them
 * (issue 1518): the admin attribute editor shows them. A PoE switch is a product with
 * `poe_ports` and no `channels`. Never storefront filters.
 */
export const ROLE_ATTRIBUTES = { poe_switch: ["uplink_ports", "uplink_speed_mbps"] } as const;

export type CheckId =
  | "stock"
  | "camera_count"
  | "recorder_signal"
  | "recorder_channels"
  | "channels_full"
  | "balun"
  | "power"
  | "poe_ports"
  | "poe_budget"
  | "disk_bays"
  | "disk_size"
  | "storage_days"
  | "installation"
  | "outside_dhaka"
  | "missing_part"
  /** A camera wish (`colour_at_night`, `audio`) that no camera's data can answer. */
  | "preference"
  /** A line's price is not the one the customer saw (`seen_prices`). */
  | "price_changed"
  /** Margin guard (#560): the package's prices are below cost + the shop's minimum margin. */
  | "margin"
  /** Wi-Fi / 4G cameras (#1350): how they reach the recorder, or that they do not. */
  | "wireless"
  /** A camera not made for outdoors picked for an outdoor spot (#1344). Only ever `warn`. */
  | "camera_mount"
  /** An add-on the customer asked for is not offered or not in stock (#1341). Only `warn`. */
  | "addon"
  /**
   * The video over a PoE switch's uplink is more than 70% of its known speed (issue 1518). Only
   * `warn`.
   */
  | "uplink";
// `margin` is only ever `block` (below cost + the shop's minimum margin). Parts without a cost
// are not reported to the customer; the server logs them for staff.

/** A part the engine replaced, and why. */
export interface Swap {
  role: LineRole;
  /** Unit prices, whole taka (`null` when the old part has no price now). */
  from: { variant_id: string; title: string; price: number | null } | null;
  to: { variant_id: string; title: string; price: number };
  reason: L10n;
}

/** One hard-disk choice on the Storage step, with its estimate. */
export interface DiskOption {
  variant_id: string;
  title: string;
  storage_tb: number;
  /** Built for recorders (`hdd_surveillance`). Absent when the shop has no value. */
  surveillance?: true;
  price: number;
  /** Estimated days at the chosen recording mode. */
  days: number;
  label: "too_small" | "just_enough" | "recommended";
}

/** Recording estimate (P-03). Always an estimate: say so on screen. */
export interface StorageEstimate {
  estimate: true;
  /** Σ cameras, GB per day, 24/7. */
  gb_per_day: number;
  disk_tb: number | null;
  days_continuous: number | null;
  days_motion: number | null;
  target_days: number;
  /**
   * What the estimate assumed (#1339, the "How we calculate" box): the recorded cameras, their
   * resolution when they all share one (null when mixed), the average bitrate per camera (H.265,
   * settings or the product's own), and how many times longer motion recording lasts.
   */
  assumed: {
    cameras: number;
    resolution_mp: number | null;
    bitrate_mbps: number;
    motion_multiplier: number;
    /**
     * Every camera's bitrate came from the shop's H.265 table (settings `bitrate_mbps`), not a
     * product's own `bitrate_mbps_est`: only then the box names the codec.
     */
    settings_bitrate: boolean;
  };
  /** Disk needed for `target_days` at the chosen recording mode, TB (one decimal). */
  need_tb: number;
  disks: DiskOption[];
}

export interface Installation {
  /** `band`: priced by package value; `survey`: above the top band, quoted after a site survey;
   *  `phone`: the shop confirms the price over the phone (settings, no amount here, nothing added
   *  to the total); `self`: the customer installs; `off`: the shop does not install
   *  (`features.installation`). */
  mode: "band" | "survey" | "phone" | "self" | "off";
  /** Whole taka, or null when not priced (`survey`, `phone`, `self`, `off`). */
  amount: number | null;
  /** Extras included in `amount` (cameras above 15 ft), shown as sub-lines. */
  extras: { label: L10n; amount: number }[];
  /** Not in the amount: outside-Dhaka travel is quoted separately. */
  quoted_separately: L10n[];
}

export interface Totals {
  currency: "BDT";
  /** Σ lines. */
  items: number;
  installation: number | null;
  /** items + installation (when priced). */
  total: number;
}

export interface BuildResult {
  builder: BuilderType;
  /**
   * `ok`: a complete package, checkout allowed; `blocked`: complete but a `block` check stands
   * (from the customer's picks); `incomplete`: a needed part is not available (see `actions`).
   */
  status: "ok" | "blocked" | "incomplete";
  /** The answers with every default filled in (what the engine used). */
  answers: ResolvedAnswers;
  /**
   * The system the System step tags as suggested (#1337), by Quick quote's rule: HD analog when a
   * complete analog package can be built for the place, cameras and wishes, else IP when an IP
   * one can, else HD analog. It ignores the customer's own system and picks.
   */
  suggested_system: SystemType;
  /**
   * The add-ons the shop offers (#1341, Builder rules): the product, its price and whether one
   * is in stock now. Empty when staff chose none; step 6 then shows no toggles.
   */
  addon_offers: AddonOffer[];
  lines: Line[];
  checks: Check[];
  swaps: Swap[];
  storage: StorageEstimate | null;
  installation: Installation;
  totals: Totals;
  /** The shop's site survey (settings), for the survey button: fee only when paid. */
  survey: { mode: SiteSurvey["mode"]; fee: number | null };
  /**
   * What the customer can do instead (S-06): when `incomplete`, or `site_survey` when the
   * package is above the top installation band and the shop offers surveys (never when off).
   */
  actions: ("request_product" | "ask_engineer" | "site_survey")[];
  /**
   * When the prices were read (ISO). Not a price promise (owner, 15 Dec 2026): the quote says
   * "Prices and stock are confirmed when you place the order"; cart and checkout use live prices.
   */
  quote: { priced_at: string; note: L10n };
}

export interface AddonOffer {
  id: Addon;
  variant_id: string;
  title: string;
  /** Today's price, whole taka; null = price on request (cannot be added). */
  price: number | null;
  in_stock: boolean;
}

/** One choosable product on a step; out-of-stock or incompatible ones are listed but disabled. */
export interface Option {
  product_id: string;
  variant_id: string;
  title: string;
  path: string;
  thumbnail: string | null;
  /** The maker, for the brand filter (cameras step, #1376); null when unknown. */
  brand?: string | null;
  /** Today's price, whole taka; null = price on request (the option is disabled). */
  price: number | null;
  stock: "in" | "low" | "out";
  disabled: boolean;
  /** Why it cannot be chosen ("Out of stock", "4 channels: you have 6 cameras"). */
  disabled_reason?: L10n;
  /** Builder values shown on the card (signal, channels, resolution_mp, storage_tb …). */
  attributes: Record<string, string | number | boolean>;
  /** Change to the package total if chosen instead of the current pick; null without a price. */
  price_difference: number | null;
  /**
   * PoE switch step (issue 1353): the units of this switch the package takes when no single
   * switch powers every camera; absent = 1.
   */
  quantity?: number;
  /**
   * The engine suggests it (#1338): the recorder one size up when the engine's own recorder would
   * be full on day one (settings `suggest_next_channel_size`), or the disk the engine picks for
   * the days asked. Never decided by the storefront.
   */
  suggested?: true;
  /** Why it is suggested ("Why upgrade? …"), when there is more to say than the tag. */
  suggested_reason?: L10n;
  /**
   * Cameras step (#1344): the groups this camera suits (by its mount data, as the engine picks),
   * only for groups that have cameras. The storefront lists it under each.
   */
  mounts?: Partial<Record<Mount, OptionMount>>;
  /**
   * Cameras step (#1439): units sold in the last `UNITS_SOLD_WINDOW_DAYS` days (builder-engine),
   * counted by the backend from delivered orders; null when fewer than `UNITS_SOLD_MIN` or unknown. The
   * storefront shows it on the Best value badge only ("Best value · 382 sold").
   */
  units_sold?: number | null;
}

/**
 * A badge on a camera in one group (#1344), each from a fixed rule over the choosable cameras of
 * that group (a price, and in stock for the group's count), at most one badge per camera, given
 * in this order:
 * - `best_match`: the camera the engine itself picks for the group (priorities and wishes);
 * - `best_value`: the lowest price per megapixel (`resolution_mp`), the cheaper on a tie;
 * - `lowest_price`: the cheapest.
 * A badge whose camera already has one is not shown (never moved to another camera).
 */
export type OptionBadge = "best_match" | "best_value" | "lowest_price";

/** One camera in one group, priced for that group's count. */
export interface OptionMount {
  /** Change to the package total if chosen for this group; null without a price. */
  price_difference: number | null;
  /** Why it cannot be chosen for this group (stock is counted for the group's cameras). */
  disabled_reason?: L10n;
  badge?: OptionBadge;
}

export interface OptionsResult {
  step: OptionStep;
  options: Option[];
  /**
   * Why the step has nothing to choose, when that is expected: only 4G cameras (#1350), which
   * record to their own card or the cloud, so no recorder or disk. Shown in place of the list.
   */
  note?: L10n;
}

// ---------------------------------------------------------------------------------------------
// Builder settings (Admin → Builder rules, B15; shop setting key `builder`)
// ---------------------------------------------------------------------------------------------

export interface InstallBand {
  /** Package value (items) up to and including this amount, whole taka. */
  up_to: number;
  price: number;
}

/**
 * The site survey the shop offers (owner, 15 Dec 2026): `off` = none (nothing promised), `free`,
 * or `paid` with `fee` in whole taka (only then). Validated by `siteSurveySchema`
 * (builder-settings.ts).
 */
export interface SiteSurvey {
  mode: "off" | "free" | "paid";
  fee?: number;
}

export type InstallationPricing = "bands" | "phone";

export interface BuilderSettings {
  /** H.265 bitrate per resolution (MP → Mbps); a product's `bitrate_mbps_est` overrides it. */
  bitrate_mbps: Record<string, number>;
  /** Motion recording lasts this many times longer than 24/7. */
  motion_multiplier: number;
  /** Default days of recording wanted. */
  target_days: number;
  /** PoE budget per IP camera, W, and the spare on top, percent. */
  poe_watts_per_camera: number;
  poe_spare_percent: number;
  /** Default cable per camera by place, metres. */
  cable_m: Record<Place, number>;
  /** Baluns per analog camera over Cat6: 2 when the product is one balun, 1 when it is a pair. */
  balun_units_per_camera: number;
  /** Suggest the next channel size when every channel is used. */
  suggest_next_channel_size: boolean;
  /** Prefer a recorder of the cameras' brand when one fits. */
  prefer_same_brand: boolean;
  /** Accessories the engine adds (variant ids chosen in admin); null = not added (warn). */
  accessories: {
    /** A video balun; `balun_units_per_camera` of them per analog camera over Cat6. */
    balun: string | null;
    power_adapter_12v: string | null;
    cat6_per_m: string | null;
    coax_per_m: string | null;
    conduit_per_m: string | null;
    /** Optional add-ons (#1341): offered on step 6 only when chosen here. */
    rack: string | null;
    monitor: string | null;
  };
  site_survey: SiteSurvey;
  installation: {
    /**
     * How installation is priced (owner, 16 Dec 2026): `bands` = by package value (the bands
     * below); `phone` = the shop confirms the price over the phone: no amount, the total is the
     * parts only, and the bands below are kept but not used.
     */
    pricing: InstallationPricing;
    /** Package value bands, ascending; above the last one → site survey. */
    bands: InstallBand[];
    /** Extra per camera mounted above 15 ft, whole taka. */
    above_15ft_per_camera: number;
  };
  /** The Security builder's rules (issue 606). */
  security: SecuritySettings;
}

/**
 * Starting values (spec §2.4, §7.1; plan decision 1, 15 Dec 2026): editable in admin, and the
 * owner confirms the shop's real installation values before the builder is switched on.
 */
export const DEFAULT_BUILDER_SETTINGS: BuilderSettings = {
  bitrate_mbps: { "2": 2, "4": 4, "5": 5, "8": 8 },
  motion_multiplier: 3,
  target_days: 30,
  poe_watts_per_camera: 7,
  poe_spare_percent: 20,
  cable_m: { home: 25, shop: 25, office: 30, factory: 50, warehouse: 50, other: 30 },
  suggest_next_channel_size: true,
  prefer_same_brand: true,
  balun_units_per_camera: 2,
  accessories: {
    balun: null,
    power_adapter_12v: null,
    cat6_per_m: null,
    coax_per_m: null,
    conduit_per_m: null,
    rack: null,
    monitor: null,
  },
  // Nothing is promised until staff choose free or paid in admin.
  site_survey: { mode: "off" },
  installation: {
    pricing: "bands",
    bands: [
      { up_to: 15000, price: 1500 },
      { up_to: 30000, price: 2000 },
      { up_to: 60000, price: 3500 },
      { up_to: 120000, price: 6000 },
    ],
    // No value in the spec: 0 until the shop sets it in admin.
    above_15ft_per_camera: 0,
  },
  // Nothing is chosen or priced until staff do it: every door type is "Ask an engineer".
  security: {
    doors: {
      glass: { lock: null, bracket: null },
      wooden: { lock: null, bracket: null },
      metal: { lock: null, bracket: null },
      shutter: { lock: null, bracket: null },
    },
    accessories: { exit_button: null, power_supply: null, backup_battery: null },
    cable_m_per_door: null,
    installation_per_door: null,
  },
};
