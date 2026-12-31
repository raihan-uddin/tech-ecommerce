/**
 * Security Package Builder (door access and attendance): the contract (issue 606;
 * docs/package-builder-spec.md §2.6). Types, the product facts its rules read, and nothing that
 * runs: the rules follow in their own file, the routes and the `security_builder` switch after
 * that. Type imports only: the backend loads this file at runtime with Node's type stripping.
 *
 * Rules every answer keeps, on top of those in builder.ts:
 * - A glass door gets a U-bracket, or the package is `incomplete`.
 * - A lock, bracket, exit button, power supply or battery is known to be one (`door_part`).
 * - A terminal for a door with a lock is known to drive a lock (`door_relay`); unknown = not
 *   suitable, and the answer says which values are missing.
 * - Only the lock may be offered while it is out of stock. It is then in `requested`, never in
 *   `lines`: it has no price there, is in no total and never goes into a cart.
 * - A door type without a lock in the settings is "Ask an engineer", never a guess.
 * - So is whatever could shut people in: a lock that stays locked in a power cut (or not known to
 *   open), no exit button, a fire or escape door.
 */
import type {
  Check,
  InstallationAnswer,
  L10n,
  Line,
  Option,
  Place,
  Swap,
  Totals,
} from "./builder.ts";

/** Step 3's door type cards. `metal` covers metal and fire doors. */
export const DOOR_TYPES = ["glass", "wooden", "metal", "shutter"] as const;
export type DoorType = (typeof DOOR_TYPES)[number];

/** Most doors in one package; more is an engineer's job. */
export const MAX_DOORS = 16;

/**
 * The product attributes the security rules read (data: issue 1773, from the maker's datasheet).
 * The attribute definitions and the catalogue import take their values from here.
 */
export const SECURITY_ATTRIBUTE_VALUES = {
  /**
   * What a product is on a door. A product chosen in the settings counts for a role only when this
   * says so, and it says one thing, so no product fills two roles.
   */
  door_part: ["exit_button", "lock", "bracket", "power_supply", "backup_battery"],
  /** Locks: `fail_safe` opens when the power is cut, `fail_secure` stays locked. */
  lock_fail_mode: ["fail_safe", "fail_secure"],
  /** Lock brackets, by the letter in the maker's name for the shape. */
  bracket_type: ["u", "l", "z", "zl"],
  /** Terminals: one or both. */
  terminal_functions: ["access", "attendance"],
} as const;
/** Yes/no: the terminal has a relay output that drives a door lock. */
export const DOOR_RELAY = "door_relay";

export type DoorPart = (typeof SECURITY_ATTRIBUTE_VALUES.door_part)[number];
export type LockFailMode = (typeof SECURITY_ATTRIBUTE_VALUES.lock_fail_mode)[number];
export type BracketType = (typeof SECURITY_ATTRIBUTE_VALUES.bracket_type)[number];
export type TerminalFunction = (typeof SECURITY_ATTRIBUTE_VALUES.terminal_functions)[number];

// ---------------------------------------------------------------------------------------------
// Settings (Admin → Builder rules, the `security` part of the `builder` shop setting)
// ---------------------------------------------------------------------------------------------

/** The products for one door type (variant ids); null = not chosen. */
export interface DoorHardware {
  /** null = "Ask an engineer" for this door type. */
  lock: string | null;
  /** For glass only a U-bracket is accepted (checked on save and again by the rules). */
  bracket: string | null;
}

export interface SecuritySettings {
  doors: Record<DoorType, DoorHardware>;
  /** Accessories per door (variant ids); null = not added, and the answer says so. */
  accessories: {
    /** Without one a door is "Ask an engineer": it might not open from the inside. */
    exit_button: string | null;
    power_supply: string | null;
    /** Offered with a fail-safe lock, which opens in a power cut. */
    backup_battery: string | null;
  };
  /** Cat6 per door, metres (the product is `accessories.cat6_per_m`); null = no cable line. */
  cable_m_per_door: number | null;
  /**
   * Installation per door, whole taka; null = not set. Never used while the shop confirms
   * installation over the phone (`installation.pricing: "phone"`).
   */
  installation_per_door: number | null;
}

// ---------------------------------------------------------------------------------------------
// Questions and answers
// ---------------------------------------------------------------------------------------------

/** Step 1: open doors and record attendance, only open doors, or only record attendance. */
export type SecurityPurpose = "access_attendance" | "access" | "attendance";

export type SecurityAnswers = {
  place: Place;
  /** Add the backup battery. */
  backup_power?: boolean;
  /** As in the CCTV builder; the camera and conduit questions do not apply. */
  installation?: Pick<InstallationAnswer, "choice" | "outside_dhaka">;
} & (
  | { purpose: Extract<SecurityPurpose, "attendance"> }
  | {
      purpose: Exclude<SecurityPurpose, "attendance">;
      /** Doors by type, each type at most once, 1 to MAX_DOORS in all. */
      doors: { type: DoorType; count: number }[];
      /**
       * One of the doors is a fire or escape door: always ends in "Ask an engineer". Always asked: an unanswered question must not read as "no".
       */
      escape_door: boolean;
    }
);

export interface SecurityEvaluateRequest {
  answers: SecurityAnswers;
  /** The customer's terminal (one per door); left out = chosen by the rules. */
  picks?: { terminal?: { variant_id: string } };
  /** As in `EvaluateRequest`. */
  seen_prices?: Record<string, number>;
}

export type SecurityRole =
  "terminal" | "lock" | "bracket" | "exit_button" | "power_supply" | "backup_battery" | "cable";

export type SecurityLine = Omit<Line, "role" | "mount"> & { role: SecurityRole };

/** Beside the name and mobile a package with a `requested` lock asks for: what they are used for. */
export const LOCK_REQUEST_CONTACT: L10n = {
  en: "This lock is out of stock. Give your name and mobile number: we use them to call you about this lock.",
  bn: "এই লক এখন স্টকে নেই। আপনার নাম ও মোবাইল নম্বর দিন: এই লকের ব্যাপারে আপনাকে কল করার জন্য আমরা এগুলো ব্যবহার করব।",
};

/** A terminal the customer can choose (step 2), or why not. Never a margin or cost. */
export type TerminalOption = Pick<
  Option,
  | "product_id"
  | "variant_id"
  | "title"
  | "path"
  | "thumbnail"
  | "brand"
  | "price"
  | "stock"
  | "disabled"
  | "disabled_reason"
  | "price_difference"
> & { functions: TerminalFunction[] };

/** A lock that is out of stock: asked for, not charged. No price on purpose. */
export interface RequestedItem {
  role: "lock";
  product_id: string;
  variant_id: string;
  title: string;
  path: string;
  thumbnail: string | null;
  quantity: number;
  reason: L10n;
}

export type SecurityCheckId =
  | "doors"
  | "lock"
  | "bracket"
  | "door_relay"
  | "backup_power"
  | "escape_door"
  | "accessory"
  | "cable"
  | "requested"
  | "installation"
  | "outside_dhaka"
  | "missing_part"
  | "stock"
  | "margin"
  | "price_changed";

export type SecurityCheck = Omit<Check, "id" | "fix"> & { id: SecurityCheckId };

export interface SecurityInstallation {
  /** `per_door`: priced; `phone`: confirmed by phone, also while a lock is only requested. */
  mode: "per_door" | "phone" | "self" | "off";
  /** Whole taka for all doors; null unless `per_door`. */
  amount: number | null;
  quoted_separately: L10n[];
}

export interface SecurityResult {
  builder: "security";
  /** As in `BuildResult`. A requested lock alone does not make a package incomplete. */
  status: "ok" | "blocked" | "incomplete";
  lines: SecurityLine[];
  /** Asked for, not charged: in no total. */
  requested: RequestedItem[];
  checks: SecurityCheck[];
  swaps: (Omit<Swap, "role"> & { role: SecurityRole })[];
  installation: SecurityInstallation;
  /** Σ `lines`, plus installation when priced. */
  totals: Totals;
  actions: ("request_product" | "ask_engineer" | "site_survey")[];
  quote: { priced_at: string; note: L10n };
}
