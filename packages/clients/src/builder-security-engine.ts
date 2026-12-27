import type { Check, L10n } from "./builder.ts";
import {
  DOOR_RELAY,
  DOOR_TYPES,
  MAX_DOORS,
  type DoorPart,
  type DoorType,
  type RequestedItem,
  type SecurityCheckId,
  type SecurityEvaluateRequest,
  type SecurityInstallation,
  type SecurityLine,
  type SecurityResult,
  type SecurityRole,
  type SecurityAnswers,
  type TerminalFunction,
  type TerminalOption,
} from "./builder-security.ts";
import { marginGuard, priceChanges, stockAcrossLines, type State } from "./builder-checks.ts";
import {
  cheapest,
  costOf,
  lineOf,
  notEnough,
  sellable,
  str,
  swapReason,
  t,
  taka,
  type EngineContext,
  type Part,
} from "./builder-parts.ts";
import { SAFETY_TEXTS } from "./builder-security-texts.ts";

/**
 * The Security Package Builder's rules (issue 606; docs/package-builder-spec.md §2.6). Pure and
 * client-agnostic like the CCTV engine: today's catalogue and the shop's settings in, one package
 * out. Fixed here, with no setting:
 * - Glass gets the chosen bracket only when its data says U; else the package is incomplete.
 * - A product counts for its role only when its data says so (`door_part`; a terminal has none), so
 *   nothing else passes for an exit button and no product fills two roles.
 * - A door with a lock needs a terminal known to drive one.
 * - Whatever could shut people in ends in "Ask an engineer", never in a finished package: a lock
 *   that stays locked in a power cut or whose behaviour is unknown, no exit button, and every fire
 *   or escape door. The owner approved only the sentences in `SAFETY_TEXTS`, not looser rules.
 * - An out-of-stock lock is `requested`: no line, no price, in no total.
 */

type Security = Omit<State, "lines" | "checks" | "swaps"> & {
  lines: SecurityLine[];
  checks: SecurityResult["checks"];
  swaps: SecurityResult["swaps"];
  requested: RequestedItem[];
  actions: Set<SecurityResult["actions"][number]>;
};

const DOOR_NAMES: Record<DoorType, L10n> = {
  glass: t("Glass door", "কাচের দরজা"),
  wooden: t("Wooden door", "কাঠের দরজা"),
  metal: t("Metal door", "মেটালের দরজা"),
  shutter: t("Rolling shutter", "রোলিং শাটার"),
};

/** Adds a check once: two door types with one lock say the same thing. */
function say(
  s: Security,
  id: SecurityCheckId,
  level: Check["level"],
  message: L10n,
  extra?: Pick<Check, "missing_data">,
) {
  if (s.checks.some((c) => c.id === id && c.message.en === message.en)) return;
  s.checks.push({ id, level, message, ...extra });
}

/** The package cannot be finished online: why, and what the customer can do instead. */
function stop(
  s: Security,
  id: SecurityCheckId,
  message: L10n,
  extra?: Pick<Check, "missing_data"> & { request?: boolean },
) {
  const { request, ...rest } = extra ?? {};
  say(s, id, "block", message, rest);
  s.missing = true;
  s.actions.add("ask_engineer");
  if (request) s.actions.add("request_product");
}

const add = (
  s: Security,
  part: Part,
  role: SecurityRole,
  quantity: number,
  auto: boolean,
  reason?: L10n,
) => s.lines.push(lineOf(part, role, quantity, auto, reason));

/**
 * A lock as a request. Field by field, so a priced line passed here loses its price: nothing with
 * an amount can enter `requested`.
 */
export const requestedItem = (
  from: Omit<RequestedItem, "role" | "reason">,
  reason: L10n,
): RequestedItem => ({
  role: "lock",
  product_id: from.product_id,
  variant_id: from.variant_id,
  title: from.title,
  path: from.path,
  thumbnail: from.thumbnail,
  quantity: from.quantity,
  reason,
});

/** Whether a product is this part of a door. Not known = no. */
const isPart = (p: Part | undefined, part: DoorPart): p is Part =>
  !!p && p.attributes.door_part === part;

/** The gap staff can fill when a chosen product does not say what it is. */
const partGap = (p: Part | undefined) =>
  p && p.attributes.door_part === undefined
    ? { missing_data: [{ key: "door_part", products: 1 }] }
    : {};

// --- Terminals ---

const functionsOf = (p: Part): TerminalFunction[] | null => {
  const v = p.attributes.terminal_functions;
  return Array.isArray(v) && v.length ? (v as TerminalFunction[]) : null;
};

/** Why a terminal does not fit, or null when it does. An unknown value never fits. */
function terminalProblem(p: Part, needs: TerminalFunction[]): L10n | null {
  const has = functionsOf(p);
  if (p.attributes.door_part !== undefined || !needs.every((f) => has?.includes(f))) {
    return t(
      `${p.title} is not known to do what you asked for.`,
      `${p.title} আপনার দরকারি কাজ করতে পারে, এমন তথ্য আমাদের কাছে নেই।`,
    );
  }
  if (needs.includes("access") && p.attributes[DOOR_RELAY] !== true) {
    return t(
      `${p.title} is not known to drive a door lock.`,
      `${p.title} দরজার লক চালাতে পারে, এমন তথ্য আমাদের কাছে নেই।`,
    );
  }
  return null;
}

function placeTerminals(
  s: Security,
  needs: TerminalFunction[],
  count: number,
  pick: { variant_id: string } | undefined,
) {
  const fits = s.catalogue.filter((p) => !terminalProblem(p, needs) && sellable(p, count));
  const picked = pick ? (s.byVariant.get(pick.variant_id) ?? null) : null;
  if (picked) {
    const problem = terminalProblem(picked, needs);
    if (problem) {
      // The customer's own terminal stays in view, and blocks.
      if (functionsOf(picked) && picked.price !== null) add(s, picked, "terminal", count, false);
      say(s, "door_relay", "block", problem);
      return;
    }
    if (sellable(picked, count)) {
      add(s, picked, "terminal", count, false);
      return;
    }
  }
  const best = cheapest(fits);
  if (!best) {
    // What staff can fill in: terminals that miss only a value.
    const gap = (key: string, miss: (p: Part) => boolean) => ({
      key,
      products: s.catalogue.filter(miss).length,
    });
    const missing_data = [
      gap("terminal_functions", (p) => p.attributes[DOOR_RELAY] === true && !functionsOf(p)),
      ...(needs.includes("access")
        ? [gap(DOOR_RELAY, (p) => !!functionsOf(p) && p.attributes[DOOR_RELAY] === undefined)]
        : []),
    ].filter((g) => g.products);
    stop(
      s,
      "missing_part",
      t(
        "No suitable terminal is in stock for this package.",
        "এই প্যাকেজের জন্য উপযুক্ত কোনো টার্মিনাল স্টকে নেই।",
      ),
      { request: true, ...(missing_data.length ? { missing_data } : {}) },
    );
    return;
  }
  if (pick) {
    s.swaps.push({
      role: "terminal",
      from: picked && { variant_id: picked.variant_id, title: picked.title, price: picked.price },
      to: { variant_id: best.variant_id, title: best.title, price: best.price! },
      reason: picked
        ? swapReason(picked, count, best)
        : t(
            `The terminal you chose is no longer sold: replaced by ${best.title}.`,
            `আপনার বেছে নেওয়া টার্মিনাল আর বিক্রি হয় না: এর বদলে ${best.title}।`,
          ),
    });
  }
  add(s, best, "terminal", count, true);
}

/** What the terminal must do, and how many there are: one per door, one for attendance only. */
const terminalNeeds = (answers: SecurityAnswers): { needs: TerminalFunction[]; count: number } =>
  answers.purpose === "attendance"
    ? { needs: ["attendance"], count: 1 }
    : {
        needs: answers.purpose === "access" ? ["access"] : ["access", "attendance"],
        count: answers.doors.reduce((n, d) => n + d.count, 0),
      };

/**
 * The terminals of step 2: the ones that can be chosen first, cheapest first; the others say why
 * not. Left out: products whose data does not say what they do. `price_difference`: the change to
 * the package if chosen instead of the terminal it has now.
 */
export function securityTerminals(
  req: SecurityEvaluateRequest,
  catalogue: Part[],
  ctx: EngineContext,
): TerminalOption[] {
  const { needs, count } = terminalNeeds(req.answers);
  const current = evaluateSecurity(req, catalogue, ctx).lines.find((l) => l.role === "terminal");
  return catalogue
    .flatMap((p) => {
      const functions = functionsOf(p);
      if (!functions || p.attributes.door_part !== undefined) return [];
      const reason =
        terminalProblem(p, needs) ??
        (p.price === null
          ? t("Price on request", "দাম জানতে যোগাযোগ করুন")
          : sellable(p, count)
            ? null
            : notEnough(p, count));
      const { product_id, variant_id, title, path, thumbnail, brand, price, stock } = p;
      return [
        {
          ...{ product_id, variant_id, title, path, thumbnail, brand, price, stock, functions },
          disabled: !!reason,
          ...(reason ? { disabled_reason: reason } : {}),
          price_difference: price === null || !current ? null : costOf(p, count) - current.total,
        },
      ];
    })
    .sort(
      (a, b) =>
        Number(a.disabled) - Number(b.disabled) ||
        (a.price ?? Infinity) - (b.price ?? Infinity) ||
        a.title.localeCompare(b.title),
    );
}

// --- Doors ---

type Doors = Map<DoorType, number>;

function placeLocks(s: Security, doors: Doors) {
  const { doors: chosen } = s.ctx.settings.security;
  const locks = new Map<Part, number>();
  for (const [type, count] of doors) {
    const name = DOOR_NAMES[type];
    const lock = s.byVariant.get(chosen[type].lock ?? "");
    if (!isPart(lock, "lock")) {
      stop(
        s,
        "lock",
        t(
          `${name.en}: ask an engineer which lock fits.`,
          `${name.bn}: কোন লক ঠিক হবে, তা একজন ইঞ্জিনিয়ারকে জিজ্ঞেস করুন।`,
        ),
        partGap(lock),
      );
      continue;
    }
    const mode = str(lock, "lock_fail_mode");
    if (mode !== "fail_safe") {
      const text = mode === "fail_secure" ? "stays_locked" : "power_cut_unknown";
      stop(
        s,
        "lock",
        SAFETY_TEXTS[text],
        mode ? {} : { missing_data: [{ key: "lock_fail_mode", products: 1 }] },
      );
      continue;
    }
    locks.set(lock, (locks.get(lock) ?? 0) + count);
    placeBracket(s, type, count);
  }
  // One product for several door types is counted together: 2 + 2 doors need 4 in stock.
  for (const [lock, count] of locks) {
    if (lock.price === null) {
      stop(
        s,
        "lock",
        t(
          `${lock.title}: ask an engineer for the price.`,
          `${lock.title}: দামের জন্য একজন ইঞ্জিনিয়ারকে জিজ্ঞেস করুন।`,
        ),
      );
    } else if (sellable(lock, count)) {
      add(s, lock, "lock", count, true);
    } else {
      const why = notEnough(lock, count);
      const reason = t(
        `${why.en}: we take your request and charge nothing for it now.`,
        `${why.bn}: আমরা আপনার অনুরোধ নিচ্ছি, এখন এর জন্য কোনো টাকা নেওয়া হবে না।`,
      );
      s.requested.push(requestedItem({ ...lock, quantity: count }, reason));
      say(s, "requested", "warn", t(`${lock.title}: ${reason.en}`, `${lock.title}: ${reason.bn}`));
    }
  }
}

function placeBracket(s: Security, type: DoorType, count: number) {
  const id = s.ctx.settings.security.doors[type].bracket;
  const name = DOOR_NAMES[type];
  if (!id && type !== "glass") {
    say(
      s,
      "bracket",
      "warn",
      t(
        `${name.en}: no bracket is included. Ask us if this door needs one.`,
        `${name.bn}: এই দরজার জন্য কোনো ব্র্যাকেট ধরা হয়নি। লাগবে কি না, আমাদের জিজ্ঞেস করুন।`,
      ),
    );
    return;
  }
  const bracket = s.byVariant.get(id ?? "");
  if (type === "glass" && (!isPart(bracket, "bracket") || str(bracket, "bracket_type") !== "u")) {
    stop(
      s,
      "bracket",
      t(
        "A glass door needs a U-bracket, and this package has none. Ask an engineer.",
        "কাচের দরজায় U-ব্র্যাকেট লাগে, কিন্তু এই প্যাকেজে তা নেই। একজন ইঞ্জিনিয়ারকে জিজ্ঞেস করুন।",
      ),
    );
    return;
  }
  if (!isPart(bracket, "bracket") || !sellable(bracket, count)) {
    stop(
      s,
      "missing_part",
      t(
        `${name.en}: the bracket for the lock is not available.`,
        `${name.bn}: লকের ব্র্যাকেট এখন পাওয়া যাচ্ছে না।`,
      ),
      { request: true },
    );
    return;
  }
  const reason = t(`${name.en}: bracket for the lock`, `${name.bn}: লকের ব্র্যাকেট`);
  add(s, bracket, "bracket", count, true, reason);
  say(s, "bracket", "ok", reason);
}

/** A part per door from the settings; false (and nothing added) when it does not fit or sell. */
function perDoor(
  s: Security,
  id: string | null,
  role: DoorPart | "cable",
  quantity: number,
): boolean {
  const part = s.byVariant.get(id ?? "");
  if (!part || !sellable(part, quantity)) return false;
  const { door_part, terminal_functions } = part.attributes;
  if (role === "cable" ? (door_part ?? terminal_functions) !== undefined : door_part !== role) {
    return false;
  }
  add(s, part, role, quantity, true);
  return true;
}

function placeDoorParts(s: Security, count: number, backup: boolean) {
  const { security, accessories } = s.ctx.settings;
  const own = security.accessories;
  if (!perDoor(s, own.exit_button, "exit_button", count)) {
    stop(
      s,
      "accessory",
      SAFETY_TEXTS.no_exit_button,
      partGap(s.byVariant.get(own.exit_button ?? "")),
    );
  }
  if (!perDoor(s, own.power_supply, "power_supply", count)) {
    say(
      s,
      "accessory",
      "warn",
      t(
        "The power supply for the lock is not in this package: ask us about it.",
        "লকের পাওয়ার সাপ্লাই এই প্যাকেজে নেই: আমাদের জিজ্ঞেস করুন।",
      ),
    );
  }
  const metres = (security.cable_m_per_door ?? 0) * count;
  if (!metres || !perDoor(s, accessories.cat6_per_m, "cable", metres)) {
    say(
      s,
      "cable",
      "warn",
      t(
        "Cable is not in this package: it depends on the distance.",
        "এই প্যাকেজে ক্যাবল নেই: কতটুকু লাগবে, তা দূরত্বের ওপর নির্ভর করে।",
      ),
    );
  }
  const battery = backup && perDoor(s, own.backup_battery, "backup_battery", count);
  if (backup && !battery) {
    say(
      s,
      "accessory",
      "warn",
      t(
        "The backup battery is not available now, so it is not in this package.",
        "ব্যাকআপ ব্যাটারি এখন পাওয়া যাচ্ছে না, তাই এই প্যাকেজে নেই।",
      ),
    );
  }
  say(
    s,
    "backup_power",
    "warn",
    battery ? SAFETY_TEXTS.opens_in_power_cut_battery : SAFETY_TEXTS.opens_in_power_cut,
  );
}

// --- Installation and the whole package ---

function installationOf(
  s: Security,
  answer: SecurityEvaluateRequest["answers"]["installation"],
  doors: number,
): SecurityInstallation {
  const none = { amount: null, quoted_separately: [] };
  if (!s.ctx.installs) return { mode: "off", ...none };
  if (answer?.choice === "self") return { mode: "self", ...none };
  const { installation, security } = s.ctx.settings;
  const price = security.installation_per_door;
  // A price only for a package that can be installed as it is.
  const phone = installation.pricing === "phone" || price === null || !doors;
  if (phone || s.missing || s.requested.length) {
    say(
      s,
      "installation",
      "ok",
      t("We confirm the installation price by phone.", "ইনস্টলেশনের খরচ আমরা ফোনে নিশ্চিত করব।"),
    );
    return { mode: "phone", ...none };
  }
  const amount = price * doors;
  say(s, "installation", "ok", t(`Installation ${taka(amount)}.`, `ইনস্টলেশন ${taka(amount)}।`));
  if (!answer?.outside_dhaka) return { mode: "per_door", amount, quoted_separately: [] };
  const travel = t(
    "Travel outside Dhaka is quoted separately.",
    "ঢাকার বাইরে যাতায়াতের খরচ আলাদা জানানো হবে।",
  );
  say(s, "outside_dhaka", "warn", travel);
  return { mode: "per_door", amount, quoted_separately: [travel] };
}

/** The Security package for these answers. Always a full answer; `status` says if it is complete. */
export function evaluateSecurity(
  req: SecurityEvaluateRequest,
  catalogue: Part[],
  ctx: EngineContext,
): SecurityResult {
  const { answers } = req;
  const s: Security = {
    ctx,
    catalogue,
    byVariant: new Map(catalogue.map((p) => [p.variant_id, p])),
    lines: [],
    checks: [],
    swaps: [],
    missing: false,
    requested: [],
    actions: new Set(),
  };
  const doors: Doors = new Map();
  let count = 0;
  if (answers.purpose === "attendance") {
    placeTerminals(s, ["attendance"], 1, req.picks?.terminal);
  } else {
    // Every count by itself: a sum hides 3 and -2.
    const whole = answers.doors.every(
      (d) => DOOR_TYPES.includes(d.type) && Number.isInteger(d.count) && d.count >= 1,
    );
    for (const d of whole ? answers.doors : []) {
      doors.set(d.type, (doors.get(d.type) ?? 0) + d.count);
      count += d.count;
    }
    if (count < 1 || count > MAX_DOORS) {
      stop(
        s,
        "doors",
        t(
          `Choose between 1 and ${MAX_DOORS} doors. For more, ask an engineer.`,
          `1 থেকে ${MAX_DOORS}টি দরজা বেছে নিন। বেশি হলে একজন ইঞ্জিনিয়ারকে জিজ্ঞেস করুন।`,
        ),
      );
    } else {
      // Anything but a plain "no" counts as a fire or escape door.
      if (answers.escape_door !== false) stop(s, "escape_door", SAFETY_TEXTS.escape_door);
      placeTerminals(s, terminalNeeds(answers).needs, count, req.picks?.terminal);
      placeLocks(s, doors);
      const locked = s.requested.length > 0 || s.lines.some((l) => l.role === "lock");
      if (locked) placeDoorParts(s, count, answers.backup_power === true);
    }
  }
  // The rules over finished lines are every builder's: they read no role and add no other.
  const shared = s as unknown as State;
  stockAcrossLines(shared);
  marginGuard(shared);
  priceChanges(shared, req.seen_prices);
  const installation = installationOf(s, answers.installation, count);
  const blocked = s.checks.some((c) => c.level === "block");
  if (s.checks.some((c) => c.id === "margin")) s.actions.add("ask_engineer");
  const items = s.lines.reduce((n, l) => n + l.total, 0);
  return {
    builder: "security",
    status: s.missing ? "incomplete" : blocked ? "blocked" : "ok",
    lines: s.lines,
    requested: s.requested,
    checks: s.checks,
    swaps: s.swaps,
    installation,
    totals: {
      currency: "BDT",
      items,
      installation: installation.amount,
      total: items + (installation.amount ?? 0),
    },
    actions: [...s.actions],
    quote: {
      priced_at: ctx.now,
      note: t(
        "Prices and stock are confirmed when you place the order.",
        "অর্ডার দেওয়ার সময় দাম ও স্টক নিশ্চিত করা হয়।",
      ),
    },
  };
}
