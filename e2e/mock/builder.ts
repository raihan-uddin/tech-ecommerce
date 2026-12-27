// CCTV Package Builder stand-in (contract: packages/clients/src/builder.ts, issue 551) for the
// storefront e2e (package-builder.spec.ts). Not the engine: a fixed, predictable package from
// fixture products the cart mock sells, so the pages and their cart add can be tested.
// - cameras: prod_2 indoors, prod_3 outdoors; recorder: prod_31 (8 ports) up to 8 cameras, else
//   prod_30 (16 ports). A recorder pick that is too small gives a blocking check with its fix.
// - place "warehouse": an `ok` package with one sold-out camera, so the cart refuses that line.
// - place "other": `incomplete` (no camera in stock), with Request product / Ask an engineer.
// - `seen_prices` that differ from today's give a `price_changed` warning.
// - Always a `margin` warning, which the storefront must never show.
// - Disk: prod_10 (1 TB) by default or prod_11 (2 TB); IP systems (the default) add a PoE switch
//   (prod_14) unless the pick is `null`. Options (GET …/options/:step): the 8-port recorder is
//   disabled for more than 8 cameras, prod_32 (out of stock) is always listed disabled.
// - Installation `self` gives no installation line; outside Dhaka is quoted separately.
// - POST …/quote/email (issue 603): signed in only (401), to the account's own email (409
//   no_email without one, email_not_confirmed until confirmed, issue 1588), answered with the masked address; GET /__mock/quote-emails lists them.
// - POST /store/builder/leads (issue 610): "Book site survey" / "Talk to an engineer". Unknown
//   keys are a 400 and a name starting with "fail" a 503, like the demand forms; otherwise 201
//   with a request number. GET /__mock/builder-leads lists what was sent (newest first).
// Off (404) unless the published theme has `flags.package_builder: true`, like the backend.
import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { customerFor, emailConfirmed } from "./auth.ts";
import { products } from "./fixtures.ts";

// Every text has its Bangla, as the engine sends (package-builder-bangla.spec.ts checks /bn).
const msg = (en: string, bn: string) => ({ en, bn });

/**
 * Test hook: the shop's site survey (admin, off | free | paid). POST /__mock/builder-survey with
 * `{ mode, fee? }`; an empty body goes back to free.
 */
const SURVEY_FREE = { mode: "free", fee: null as number | null };
let surveyNow = SURVEY_FREE;
/** Test hook: installation pricing mode ("band" | "phone"). POST /__mock/builder-install-mode. */
let installModeNow: "band" | "phone" = "band";

/**
 * Test hooks. POST /__mock/builder-price with `{ index, price }` sets one fixture product's price
 * for the builder (an empty body clears them): "a part's price changed in the store". Stock
 * overrides are the store mock's own (`/__mock/stock`), passed in by the router.
 */
const priceNow = new Map<number, number>();
/**
 * Test hook: a slow or failing engine. POST /__mock/builder-evaluate with `{ delay?, fail? }`:
 * every evaluate answers after `delay` ms, with a 503 while `fail` is true. An empty body clears.
 */
let evaluateNow = { delay: 0, fail: false };
/** Quotes "emailed" by POST /store/builder/cctv/quote/email (issue 603). */
const quoteEmails: { to: string; locale: string; total: number }[] = [];
/** Builder leads as the storefront sent them (issue 610), newest first. */
const leads: Record<string, unknown>[] = [];
const LEAD_KEYS = [
  "kind",
  "name",
  "phone",
  "area",
  "preferred_date",
  "note",
  "request",
  "locale",
  "website",
];
let outNow: (productId: string) => boolean = () => false;

function part(i: number) {
  const p = products[i]!;
  const v = p.variants[0]!;
  return {
    id: v.id,
    title: p.title,
    path: `/${p.handle}`,
    price: priceNow.get(i) ?? v.calculated_price.calculated_amount,
  };
}

/** Sold out in the store mock, by its own stock or by an override. */
const soldOut = (i: number) =>
  outNow(products[i]!.id) || (products[i] as { stock_state?: string }).stock_state === "out";

/** Like the engine: the first camera of the list that is in stock (never a sold-out one). */
const inStock = (among: number[]) => among.find((i) => !soldOut(i));

const CAM_IN = 2;
const CAM_OUT = 3;
/** A second in-stock camera (a customer can pick it instead). */
const CAM_ALT = 6;
const NVR_8 = 31;
const NVR_16 = 30;
const NVR_OUT = 32;
/** A call-for-price recorder (options only). */
const NVR_ON_REQUEST = 35;
const DISK_1 = 10;
const DISK_2 = 11;
const POE = 14;
const CABLE = 36;
/** Stand-ins for the step 6 add-ons (#1341). */
const ADDON: Record<"rack" | "monitor", number> = { rack: 22, monitor: 21 };
const DEFAULT_CABLE_M: Record<string, number> = {
  home: 25,
  shop: 25,
  office: 30,
  factory: 50,
  warehouse: 50,
  other: 30,
};
const DISK_TB: Record<number, number> = { [DISK_1]: 1, [DISK_2]: 2 };
/** Out of stock in the cart mock (prod_0). */
const SOLD_OUT = 0;
const INSTALL_BAND = 2500;

interface Answers {
  place?: string;
  cameras?: { indoor?: number; outdoor?: number };
  system?: string;
  recording?: string;
  target_days?: number;
  cable_m_per_camera?: number;
  installation?: { choice?: string; outside_dhaka?: boolean };
  has_recorder?: boolean;
  recorder_channels?: number;
  colour_at_night?: boolean;
  audio?: boolean;
  priorities?: string[];
  addons?: string[];
}
interface Picks {
  cameras?: { variant_id?: string; quantity?: number; mount?: string }[];
  recorder?: { variant_id?: string };
  disk?: { variant_id?: string };
  poe_switch?: { variant_id?: string } | null;
}

const fixtureOf = (variantId: string | undefined, among: number[]) =>
  among.find((i) => part(i).id === variantId);

/** Estimated days of a disk for these cameras (mock: 7 days per TB for 4 cameras, motion ×3). */
function diskDays(i: number, cameras: number, recording: string | undefined) {
  const days = Math.max(1, Math.round((DISK_TB[i]! * 7 * 4) / Math.max(1, cameras)));
  return recording === "motion" ? days * 3 : days;
}

function build(answers: Answers, picks: Picks = {}, seen: Record<string, number> = {}) {
  const indoor = Math.max(0, Number(answers.cameras?.indoor ?? 0));
  const outdoor = Math.max(0, Number(answers.cameras?.outdoor ?? 0));
  const total = indoor + outdoor;
  const checks: Record<string, unknown>[] = [];
  const lines: Record<string, unknown>[] = [];
  const line = (role: string, i: number, quantity: number, auto: boolean, mount?: string) => {
    const p = part(i);
    lines.push({
      role,
      product_id: products[i]!.id,
      variant_id: p.id,
      title: p.title,
      path: p.path,
      thumbnail: null,
      quantity,
      unit_price: p.price,
      total: p.price * quantity,
      auto,
      ...(mount ? { mount } : {}),
    });
  };
  // Camera picks by group (#1344: every pick names its mount), or an older pick of one model for
  // every camera; a sold-out pick is never used.
  const byMount = !!picks.cameras?.length && picks.cameras.every((c) => c.mount);
  const usable = (id: string | undefined) => {
    const i = fixtureOf(id, [CAM_IN, CAM_OUT, CAM_ALT]);
    return i !== undefined && !soldOut(i) ? i : undefined;
  };
  const picked = byMount ? undefined : usable(picks.cameras?.[0]?.variant_id);
  const pickFor = (m: string) =>
    byMount ? usable(picks.cameras!.find((c) => c.mount === m)?.variant_id) : undefined;
  // Otherwise indoor and outdoor models in order of preference; a sold-out one gives way to the
  // next, and no camera left in stock makes the package incomplete (the hub then shows nothing).
  // Quality-first or audio wish prefers the higher-priced alternate camera so e2e sees API pricing.
  const preferAlt = answers.priorities?.[0] === "quality" || answers.audio === true;
  const camIn = pickFor("indoor") ?? inStock(preferAlt ? [CAM_ALT, CAM_IN] : [CAM_IN, CAM_ALT]);
  const camOut = pickFor("outdoor") ?? inStock(preferAlt ? [CAM_ALT, CAM_OUT] : [CAM_OUT, CAM_ALT]);
  const noCamera =
    picked === undefined &&
    ((indoor > 0 && camIn === undefined) || (outdoor > 0 && camOut === undefined));
  const incomplete = answers.place === "other" || noCamera;
  if (!incomplete) {
    if (picked !== undefined) {
      if (total) line("camera", picked, total, false);
    } else if (camIn === camOut && camIn !== undefined) {
      if (total) line("camera", camIn, total, false);
    } else {
      if (indoor) line("camera", camIn!, indoor, false, "indoor");
      if (outdoor) line("camera", camOut!, outdoor, false, "outdoor");
    }
    // Mount check (#1344): prod_2 is the indoor-only camera.
    if (outdoor && (picked ?? camOut) === CAM_IN) {
      checks.push({
        id: "camera_mount",
        level: "warn",
        message: msg(
          `${part(CAM_IN).title} is not made for outdoors (no outdoor or IP66 rating): choose an outdoor camera for the ${outdoor} outdoor spots.`,
          `${part(CAM_IN).title} বাইরের জন্য নয় (আউটডোর বা IP66 রেটিং নেই): বাইরের ${outdoor}টি জায়গার জন্য আউটডোর ক্যামেরা বেছে নিন।`,
        ),
      });
    }
    // A part sold out between pricing and the cart add: the cart refuses it (all or nothing).
    if (answers.place === "warehouse") line("camera", SOLD_OUT, 1, false);
  } else {
    checks.push({
      id: "missing_part",
      level: "block",
      message: msg("No camera in stock for this place.", "এই জায়গার জন্য স্টকে কোনো ক্যামেরা নেই।"),
    });
  }
  const small = part(NVR_8);
  const big = part(NVR_16);
  const recorder =
    picks.recorder?.variant_id === small.id || picks.recorder?.variant_id === big.id
      ? picks.recorder.variant_id === small.id
        ? NVR_8
        : NVR_16
      : total > 8
        ? NVR_16
        : NVR_8;
  const own = answers.has_recorder === true;
  if (!incomplete && !own) line("recorder", recorder, 1, !picks.recorder);
  const disk = fixtureOf(picks.disk?.variant_id, [DISK_1, DISK_2]) ?? DISK_1;
  if (!incomplete && !own) line("disk", disk, 1, !picks.disk);
  const system = answers.system ?? "ip";
  if (!incomplete && system !== "analog" && picks.poe_switch !== null) {
    line("poe_switch", POE, 1, !picks.poe_switch);
  }
  const cableM =
    typeof answers.cable_m_per_camera === "number" && answers.cable_m_per_camera > 0
      ? answers.cable_m_per_camera
      : (DEFAULT_CABLE_M[answers.place ?? "home"] ?? 30);
  if (
    !incomplete &&
    total > 0 &&
    (system === "analog" || answers.cable_m_per_camera !== undefined)
  ) {
    line("cable", CABLE, Math.round(total * cableM), true);
  }
  // Add-ons the customer asked for (#1341): one each, never unasked.
  if (!incomplete) {
    for (const id of answers.addons ?? [])
      if (id in ADDON) line(id, ADDON[id as "rack"]!, 1, false);
  }
  const self = answers.installation?.choice === "self";
  const targetDays = answers.target_days ?? 30;
  // Wishes no fixture camera can answer (none has night colour data): a `preference` warning.
  if (answers.colour_at_night) {
    checks.push({
      id: "preference",
      level: "warn",
      message: msg(
        "No camera in stock says it shows colour at night, so we could not pick one for it.",
        "স্টকে রাতে রঙিন ছবির তথ্যসহ কোনো ক্যামেরা নেই, তাই এ জন্য বেছে দেওয়া যায়নি।",
      ),
    });
  }
  // Check recorder channels: either the chosen recorder or the customer's own recorder channels.
  if (own && !incomplete && typeof answers.recorder_channels === "number") {
    const ch = answers.recorder_channels;
    if (total > ch) {
      checks.push({
        id: "recorder_channels",
        level: "block",
        message: msg(
          `Your recorder has ${ch} channels for ${total} cameras.`,
          `আপনার রেকর্ডারে ${total}টি ক্যামেরার জন্য ${ch}টি চ্যানেল।`,
        ),
      });
    } else {
      checks.push({
        id: "recorder_channels",
        level: "ok",
        message: msg("Your recorder has enough channels.", "আপনার রেকর্ডারে পর্যাপ্ত চ্যানেল আছে।"),
      });
    }
  } else if (!own && !incomplete && recorder === NVR_8 && total > 8) {
    checks.push({
      id: "recorder_channels",
      level: "block",
      message: msg(
        `The recorder has 8 ports for ${total} cameras.`,
        `রেকর্ডারে ${total}টি ক্যামেরার জন্য 8টি পোর্ট।`,
      ),
      fix: {
        role: "recorder",
        variant_id: big.id,
        title: big.title,
        price_difference: big.price - small.price,
        label: msg("Switch to the 16-port recorder", "16 পোর্টের রেকর্ডারে বদলান"),
      },
    });
  } else if (!own && !incomplete) {
    checks.push({
      id: "recorder_channels",
      level: "ok",
      message: msg("Recorder ports fit every camera.", "রেকর্ডারের পোর্টে সব ক্যামেরা চলবে।"),
    });
  }
  for (const l of lines) {
    const was = seen[l.variant_id as string];
    if (was !== undefined && was !== l.unit_price) {
      checks.push({
        id: "price_changed",
        level: "warn",
        message: msg(
          `${l.title as string}: the price changed.`,
          `${l.title as string}: দাম বদলেছে।`,
        ),
        price_change: { from: was, to: l.unit_price },
      });
    }
  }
  checks.push({
    id: "margin",
    level: "warn",
    message: msg("STAFF ONLY margin below minimum", "STAFF ONLY margin"),
  });
  const items = lines.reduce((n, l) => n + (l.total as number), 0);
  const blocked = checks.some((c) => c.level === "block");
  return {
    builder: "cctv",
    status: incomplete ? "incomplete" : blocked ? "blocked" : "ok",
    answers: {
      ...answers,
      system,
      recording: answers.recording ?? "continuous",
      target_days: targetDays,
      cable_m_per_camera: cableM,
      installation: { choice: self ? "self" : "install", ...answers.installation },
    },
    // System step tag (#1337): the mock always suggests HD analog (its own default is IP).
    suggested_system: "analog",
    // Step 6 add-ons the shop offers (#1341): fixtures stand in for a rack and a monitor.
    addon_offers: (["rack", "monitor"] as const).map((id) => ({
      id,
      variant_id: part(ADDON[id]).id,
      title: part(ADDON[id]).title,
      price: part(ADDON[id]).price,
      in_stock: !soldOut(ADDON[id]),
    })),
    lines,
    checks,
    swaps:
      picks.recorder || recorder === NVR_8
        ? []
        : [
            {
              role: "recorder",
              from: { variant_id: small.id, title: small.title, price: small.price },
              to: { variant_id: big.id, title: big.title, price: big.price },
              reason: msg(
                "More cameras than the 8-port recorder takes.",
                "8 পোর্টের রেকর্ডারের চেয়ে বেশি ক্যামেরা।",
              ),
            },
          ],
    storage:
      incomplete || own
        ? null
        : {
            estimate: true,
            gb_per_day: 40,
            disk_tb: DISK_TB[disk],
            days_continuous: diskDays(disk, total, "continuous"),
            days_motion: diskDays(disk, total, "motion"),
            target_days: targetDays,
            // The "How we calculate" box (#1339): every camera 2MP at 2 Mbps, motion × 3.
            assumed: {
              cameras: total,
              resolution_mp: 2,
              bitrate_mbps: 2,
              motion_multiplier: 3,
              settings_bitrate: true,
            },
            need_tb:
              Math.round((40 * targetDays) / (answers.recording === "motion" ? 3 : 1) / 100) / 10,
            disks: [DISK_1, DISK_2].map((i) => {
              const days = diskDays(i, total, answers.recording);
              return {
                variant_id: part(i).id,
                title: `${DISK_TB[i]} TB Surveillance Hard Disk`,
                storage_tb: DISK_TB[i],
                price: part(i).price,
                days,
                label:
                  days < targetDays ? "too_small" : i === DISK_2 ? "recommended" : "just_enough",
              };
            }),
          },
    installation: {
      mode: incomplete ? "survey" : self ? "self" : installModeNow,
      amount: incomplete || self || installModeNow === "phone" ? null : INSTALL_BAND,
      extras: [],
      quoted_separately:
        !self && installModeNow === "band" && answers.installation?.outside_dhaka
          ? [
              msg(
                "Travel outside Dhaka is quoted separately.",
                "ঢাকার বাইরে যাতায়াত খরচ আলাদা জানানো হবে।",
              ),
            ]
          : [],
    },
    totals: {
      currency: "BDT",
      items,
      installation: incomplete || self || installModeNow === "phone" ? null : INSTALL_BAND,
      total: items + (incomplete || self || installModeNow === "phone" ? 0 : INSTALL_BAND),
    },
    actions: incomplete
      ? ["request_product", "ask_engineer", ...(surveyNow.mode === "off" ? [] : ["site_survey"])]
      : [],
    survey: surveyNow,
    quote: {
      priced_at: new Date().toISOString(),
      note: msg(
        "Prices and stock are confirmed when you place the order.",
        "অর্ডার করার সময় দাম ও স্টক নিশ্চিত করা হয়।",
      ),
    },
  };
}

/** GET …/options/:step: choosable products with the change to the total. */
function options(step: string, answers: Answers, picks: Picks) {
  const pkg = build(answers, picks);
  const total = Number(answers.cameras?.indoor ?? 0) + Number(answers.cameras?.outdoor ?? 0);
  const role = step === "disk" ? "disk" : step;
  const now = pkg.lines.find((l) => l.role === role) as { unit_price: number } | undefined;
  const card = (
    i: number,
    extra: {
      disabled?: boolean;
      reason?: [string, string];
      attrs: object;
      /** Call for price: the engine sends price 0 with this reason. */
      onRequest?: boolean;
    },
  ) => {
    const p = part(i);
    const fixture = products[i]!;
    const out =
      (fixture as { stock_state?: string }).stock_state === "out" ||
      i === NVR_OUT ||
      i === SOLD_OUT;
    return {
      product_id: fixture.id,
      variant_id: p.id,
      title: step === "disk" ? `${DISK_TB[i]} TB Surveillance Hard Disk` : p.title,
      path: p.path,
      thumbnail: null,
      price: extra.onRequest ? null : p.price,
      stock: out ? "out" : "in",
      disabled: out || !!extra.disabled || !!extra.onRequest,
      ...(extra.onRequest
        ? { disabled_reason: msg("Price on request", "দাম জানতে যোগাযোগ করুন") }
        : out
          ? { disabled_reason: msg("Out of stock", "স্টকে নেই") }
          : extra.reason
            ? { disabled_reason: msg(...extra.reason) }
            : {}),
      attributes: extra.attrs,
      price_difference: extra.onRequest ? null : p.price - (now?.unit_price ?? 0),
    };
  };
  if (step === "recorder") {
    // "costs ৳N more / ৳N less / the same today", as the engine words it (#1338 review M1).
    const upCost = () => {
      const d = part(NVR_16).price - part(NVR_8).price;
      const n = `৳${Math.abs(d).toLocaleString("en-US")}`;
      return d > 0
        ? msg(`costs ${n} more today`, `আজ ${n} বেশি`)
        : d < 0
          ? msg(`costs ${n} less today`, `আজ ${n} কম`)
          : msg("costs the same today", "আজ একই দাম");
    };
    return [
      card(NVR_8, {
        disabled: total > 8,
        ...(total > 8
          ? {
              reason: [
                `8 channels: you have ${total} cameras`,
                `8 চ্যানেল: আপনার ${total}টি ক্যামেরা`,
              ] as [string, string],
            }
          : {}),
        attrs: { channels: 8, signal: "ip" },
      }),
      {
        ...card(NVR_16, { attrs: { channels: 16, signal: "ip" } }),
        // #1338: exactly 8 cameras fill the 8-port recorder, so the 16-port is suggested.
        ...(total === 8
          ? {
              suggested: true,
              suggested_reason: msg(
                `Why upgrade? Adding camera 9 later to an 8-channel recorder means buying a new recorder. The 16-channel ${upCost().en}.`,
                `কেন বড়টি? 8-চ্যানেল রেকর্ডারে পরে 9তম ক্যামেরা যোগ করতে নতুন রেকর্ডার কিনতে হবে। 16-চ্যানেলেরটির দাম ${upCost().bn}।`,
              ),
            }
          : {}),
      },
      card(NVR_OUT, { attrs: { channels: 16, signal: "ip" } }),
      card(NVR_ON_REQUEST, { attrs: { channels: 32, signal: "ip" }, onRequest: true }),
    ];
  }
  if (step === "disk")
    return [DISK_1, DISK_2].map((i) => ({
      ...card(i, { attrs: { storage_tb: DISK_TB[i]! } }),
      // #1338: the 2 TB is the one the mock calls "recommended".
      ...(i === DISK_2 ? { suggested: true } : {}),
    }));
  if (step === "poe_switch") return [card(POE, { attrs: { poe_ports: 8 } })];
  if (step === "cameras") {
    // Groups (#1344): prod_2 indoors only, prod_3 outdoors only, prod_6 and the sold-out prod_0
    // both. Per group: the change for that group's count against its camera now, and badges
    // (the camera the mock picks is the best match; prod_6 is the best value otherwise).
    const counts: Record<string, number> = {
      indoor: Number(answers.cameras?.indoor ?? 0),
      outdoor: Number(answers.cameras?.outdoor ?? 0),
    };
    const where: Record<number, string[]> = {
      [CAM_IN]: ["indoor"],
      [CAM_OUT]: ["outdoor"],
      [CAM_ALT]: ["indoor", "outdoor"],
      [SOLD_OUT]: ["indoor", "outdoor"],
    };
    const cams = pkg.lines.filter((l) => l.role === "camera") as {
      variant_id: string;
      unit_price: number;
      mount?: string;
    }[];
    const nowFor = (m: string) => (cams.find((l) => l.mount === m) ?? cams.find((l) => !l.mount))!;
    const best = (m: string) => {
      const preferAlt = answers.priorities?.[0] === "quality" || answers.audio === true;
      return inStock(
        preferAlt
          ? [CAM_ALT, m === "indoor" ? CAM_IN : CAM_OUT]
          : [m === "indoor" ? CAM_IN : CAM_OUT, CAM_ALT],
      );
    };
    return [CAM_IN, CAM_OUT, CAM_ALT, SOLD_OUT].map((i) => {
      const c = card(i, { attrs: { resolution_mp: 2 + (i % 3), signal: "ip" } });
      const mounts: Record<string, object> = {};
      for (const m of where[i]!) {
        if (!counts[m]) continue;
        const badge =
          i === SOLD_OUT
            ? undefined
            : i === best(m)
              ? "best_match"
              : i === CAM_ALT
                ? "best_value"
                : undefined;
        mounts[m] = {
          price_difference: (c.price ?? 0) * counts[m]! - (nowFor(m)?.unit_price ?? 0) * counts[m]!,
          ...(c.disabled ? { disabled_reason: c.disabled_reason } : {}),
          ...(badge ? { badge } : {}),
        };
      }
      // "N sold" (#1439): the backend sends it from 10 units up, else null.
      return { ...c, mounts, units_sold: i === CAM_ALT ? 382 : null };
    });
  }
  return [];
}

/**
 * A package for POST /store/carts/:id/packages (issue 594), priced like the evaluate route.
 * The storefront always sends `kind: "evaluate"`; anything else is not this mock's.
 */
export function packageForCart(source: unknown) {
  const s = (source ?? {}) as { kind?: string; request?: { answers?: Answers; picks?: Picks } };
  if (s.kind !== "evaluate" || !s.request?.answers) return null;
  const answers = s.request.answers;
  const result = build(answers, s.request.picks ?? {}) as unknown as {
    status: string;
    lines: { role: string; variant_id: string; quantity: number; mount?: string }[];
    installation: { mode: string; amount: number | null };
    checks: unknown[];
  };
  // Like the backend: the group's name and its "Edit in builder" state are made here.
  const n = Number(answers.cameras?.indoor ?? 0) + Number(answers.cameras?.outdoor ?? 0);
  const place = PLACE_NAMES[answers.place ?? "other"] ?? PLACE_NAMES.other!;
  const label = {
    en: `CCTV package · ${place.en} · ${n} ${n === 1 ? "camera" : "cameras"}`,
    bn: `সিসিটিভি প্যাকেজ · ${place.bn} · ${n}টি ক্যামেরা`,
  };
  const picks = (role: string) => result.lines.find((l) => l.role === role);
  const pick = (l?: { variant_id: string; quantity: number }) =>
    l ? { variant_id: l.variant_id, quantity: l.quantity } : undefined;
  const edit = (id: string) =>
    Buffer.from(
      JSON.stringify({
        answers,
        picks: {
          // Like the backend's reopenPicks: each camera keeps its mount, so the state prices the same.
          cameras: result.lines
            .filter((l) => l.role === "camera")
            .map((l) => ({ ...pick(l), ...(l.mount ? { mount: l.mount } : {}) })),
          recorder: pick(picks("recorder")),
          disk: pick(picks("disk")),
        },
        step: 7,
        replace: id,
      }),
    ).toString("base64url");
  return { ...result, label, edit };
}

const PLACE_NAMES: Record<string, { en: string; bn: string }> = {
  home: { en: "Home / flat", bn: "বাসা / ফ্ল্যাট" },
  shop: { en: "Shop", bn: "দোকান" },
  office: { en: "Office", bn: "অফিস" },
  factory: { en: "Factory / building", bn: "কারখানা / ভবন" },
  warehouse: { en: "Warehouse", bn: "গুদাম" },
  other: { en: "Other", bn: "অন্যান্য" },
};

/**
 * Shared package links (issue 600; backend: src/lib/builder/share.ts). In memory: the request as
 * shared, and the lines and total of that moment. Like the backend: only an `ok` package (409);
 * the same package at the same prices keeps its code; a view prices it again and names the price
 * changes and the parts sold out since (with today's part of that role as the swap).
 */
type StoredLine = {
  role: string;
  variant_id: string;
  product_id: string;
  title: string;
  quantity: number;
  unit_price: number;
  total: number;
  mount?: string;
};
const shares = new Map<
  string,
  { request: Record<string, unknown>; lines: StoredLine[]; total: number; at: string }
>();
const shareCodes = new Map<string, string>();
const SHARE_CODE = /^[A-Za-z0-9_-]{22}$/;

const stored = (lines: Record<string, unknown>[]): StoredLine[] =>
  lines.map((l) => ({
    role: l.role as string,
    variant_id: l.variant_id as string,
    product_id: l.product_id as string,
    title: l.title as string,
    quantity: l.quantity as number,
    unit_price: l.unit_price as number,
    total: l.total as number,
    ...(l.mount ? { mount: l.mount as string } : {}),
  }));

function shareView(code: string) {
  const s = shares.get(code);
  if (!s) return null;
  const req = s.request as { answers: Answers; picks?: Picks };
  const r = build(req.answers, req.picks ?? {}) as unknown as {
    status: string;
    answers: Answers;
    lines: Record<string, unknown>[];
    checks: { id: string; level: string }[];
    installation: { mode: string; amount: number | null };
    totals: { total: number };
  };
  const now = stored(r.lines);
  const key = (l: StoredLine) => `${l.role}|${l.variant_id}|${l.mount ?? ""}`;
  const today = new Map(now.map((l) => [key(l), l]));
  const index = (variantId: string) => products.findIndex((p) => p.variants[0]!.id === variantId);
  const n = Number(req.answers.cameras?.indoor ?? 0) + Number(req.answers.cameras?.outdoor ?? 0);
  const place = PLACE_NAMES[req.answers.place ?? "other"] ?? PLACE_NAMES.other!;
  return {
    code,
    shared_at: s.at,
    request: s.request,
    label: {
      en: `CCTV package · ${place.en} · ${n} ${n === 1 ? "camera" : "cameras"}`,
      bn: `সিসিটিভি প্যাকেজ · ${place.bn} · ${n}টি ক্যামেরা`,
    },
    shared: { total: s.total, lines: s.lines },
    current: {
      status: r.status,
      total: r.totals.total,
      lines: now,
      installation: r.installation,
      checks: r.checks.filter((c) => c.level !== "ok" && c.id !== "margin"),
    },
    price_changes: s.lines.flatMap((l) => {
      const t = today.get(key(l));
      return t && t.unit_price !== l.unit_price
        ? [{ variant_id: l.variant_id, title: l.title, from: l.unit_price, to: t.unit_price }]
        : [];
    }),
    stock_flags: s.lines
      .filter((l) => {
        const i = index(l.variant_id);
        return i < 0 || soldOut(i);
      })
      .map((l) => {
        const instead = now.find(
          (x) =>
            x.role === l.role &&
            x.variant_id !== l.variant_id &&
            (x.mount ?? "") === (l.mount ?? ""),
        );
        return {
          variant_id: l.variant_id,
          title: l.title,
          swap: instead
            ? {
                variant_id: instead.variant_id,
                title: instead.title,
                price: instead.unit_price,
                reason: null,
              }
            : null,
        };
      }),
  };
}

const securityShares = new Map<string, object>();

/** The builder routes; true when it answered. `on`: the published theme's switch. */
export function handleBuilder(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  on: boolean,
  json: (res: ServerResponse, status: number, body: unknown) => void,
  isOut: (productId: string) => boolean = () => false,
): boolean {
  outNow = isOut;
  if (url.pathname === "/__mock/builder-price" && req.method === "POST") {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = raw ? (JSON.parse(raw) as { index?: number; price?: number }) : null;
      if (body?.index !== undefined && body.price !== undefined)
        priceNow.set(body.index, body.price);
      else priceNow.clear();
      json(res, 200, { ok: true });
    });
    return true;
  }
  if (url.pathname === "/__mock/builder-survey" && req.method === "POST") {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = raw ? (JSON.parse(raw) as { mode?: string; fee?: number }) : null;
      surveyNow = body?.mode
        ? { mode: body.mode, fee: body.mode === "paid" ? (body.fee ?? null) : null }
        : SURVEY_FREE;
      json(res, 200, { ok: true });
    });
    return true;
  }
  if (url.pathname === "/__mock/builder-install-mode" && req.method === "POST") {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = raw ? (JSON.parse(raw) as { mode?: string }) : null;
      installModeNow = body?.mode === "phone" ? "phone" : "band";
      json(res, 200, { ok: true });
    });
    return true;
  }
  // A shared Security package (issue 609), answered as sent here: the mock has no such engine.
  if (url.pathname === "/__mock/security-share" && req.method === "POST") {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const code = randomBytes(16).toString("base64url");
      securityShares.set(code, { ...(JSON.parse(raw) as object), code });
      json(res, 200, { code });
    });
    return true;
  }
  if (url.pathname === "/__mock/builder-evaluate" && req.method === "POST") {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = raw ? (JSON.parse(raw) as { delay?: number; fail?: boolean }) : null;
      evaluateNow = { delay: body?.delay ?? 0, fail: body?.fail === true };
      json(res, 200, { ok: true });
    });
    return true;
  }
  if (url.pathname === "/__mock/quote-emails" && req.method === "GET") {
    json(res, 200, { emails: quoteEmails });
    return true;
  }
  if (url.pathname === "/__mock/builder-leads" && req.method === "GET") {
    json(res, 200, { leads });
    return true;
  }
  if (!url.pathname.startsWith("/store/builder/")) return false;
  if (!on) {
    json(res, 404, { type: "not_found", message: "not found" });
    return true;
  }
  const step = /^\/store\/builder\/cctv\/options\/([a-z_]+)$/.exec(url.pathname)?.[1];
  if (req.method === "GET" && step) {
    if (!["cameras", "recorder", "disk", "poe_switch"].includes(step)) {
      json(res, 404, { type: "not_found", message: `Unknown step: ${step}` });
      return true;
    }
    const answers = JSON.parse(url.searchParams.get("answers") ?? "{}") as Answers;
    const picks = JSON.parse(url.searchParams.get("picks") ?? "{}") as Picks;
    json(res, 200, { step, options: options(step, answers, picks) });
    return true;
  }
  const shared = /^\/store\/builder(?:\/cctv)?\/share\/([^/]+)$/.exec(url.pathname)?.[1];
  if (req.method === "GET" && shared !== undefined) {
    const view = securityShares.get(shared) ?? (SHARE_CODE.test(shared) ? shareView(shared) : null);
    if (!view) json(res, 404, { type: "not_found", message: "Shared package not found" });
    else json(res, 200, { share: view });
    return true;
  }
  if (req.method !== "POST") {
    json(res, 404, { type: "not_found", message: "not found" });
    return true;
  }
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const body = JSON.parse(raw || "{}") as Record<string, unknown>;
    if (url.pathname === "/store/builder/leads") {
      const unknown = Object.keys(body).filter((k) => !LEAD_KEYS.includes(k));
      if (unknown.length) {
        return json(res, 400, { type: "invalid_data", message: `unknown keys: ${unknown}` });
      }
      if (/^fail/i.test(String(body.name ?? ""))) {
        return json(res, 503, { type: "unavailable", message: "mock failure" });
      }
      leads.unshift(body);
      const number = `R-2026-${String(leads.length).padStart(5, "0")}`;
      return json(res, 201, { ok: true, lead_number: number });
    }
    if (url.pathname === "/store/builder/cctv/evaluate") {
      // Like the backend's validator: no answers is a 400, never a crashed mock.
      if (!body.answers) return json(res, 400, { type: "invalid_data", message: "answers" });
      const { delay, fail } = evaluateNow;
      const send = () =>
        fail
          ? json(res, 503, { type: "unavailable", message: "mock failure" })
          : json(
              res,
              200,
              build(body.answers as Answers, body.picks as never, body.seen_prices as never),
            );
      return delay ? void setTimeout(send, delay) : send();
    }
    if (url.pathname === "/store/builder/cctv/share") {
      const request = (body.request ?? {}) as { answers?: Answers; picks?: Picks };
      if (!request.answers) return json(res, 400, { type: "invalid_data", message: "request" });
      const r = build(request.answers, request.picks ?? {}) as unknown as {
        status: string;
        lines: Record<string, unknown>[];
        totals: { total: number };
      };
      if (r.status !== "ok") return json(res, 409, { code: "package_not_ready" });
      const lines = stored(r.lines);
      // Like the backend: the parts priced now are kept as picks, so the package reopens the same.
      const cameras = lines.filter((l) => l.role === "camera");
      const one = (role: string) => {
        const l = lines.find((x) => x.role === role);
        return l ? { variant_id: l.variant_id, quantity: l.quantity } : undefined;
      };
      const kept = {
        answers: request.answers,
        picks: {
          cameras: cameras.map((l) => ({
            variant_id: l.variant_id,
            quantity: l.quantity,
            ...(l.mount ? { mount: l.mount } : {}),
          })),
          ...(one("recorder") ? { recorder: one("recorder") } : {}),
          ...(one("disk") ? { disk: one("disk") } : {}),
          ...(one("poe_switch") ? { poe_switch: one("poe_switch") } : {}),
        },
      };
      const fingerprint = JSON.stringify([kept, lines, r.totals.total]);
      let code = shareCodes.get(fingerprint);
      if (!code) {
        code = randomBytes(16).toString("base64url");
        shareCodes.set(fingerprint, code);
        shares.set(code, {
          request: kept,
          lines,
          total: r.totals.total,
          at: new Date().toISOString(),
        });
      }
      return json(res, 201, { code });
    }
    if (url.pathname === "/store/builder/cctv/quote") {
      // The PDF quotation (issue 597): a tiny PDF whose text names the package's total and the
      // locale, priced like evaluate from the request. The real drawing is the backend's.
      const request = (body.request ?? {}) as { answers?: Answers; picks?: Picks };
      const r = build(request.answers ?? {}, request.picks ?? {}) as unknown as {
        status: string;
        totals: { total: number };
      };
      if (r.status !== "ok") return json(res, 409, { code: "package_not_ready" });
      res.writeHead(200, {
        "content-type": "application/pdf",
        "content-disposition": 'inline; filename="MOCK-Q-0000.pdf"',
      });
      return res.end(`%PDF-1.4\n% total=${r.totals.total} locale=${String(body.locale)}\n%%EOF\n`);
    }
    if (url.pathname === "/store/builder/cctv/quote/email") {
      // Like the backend: the session customer's own email, never an address from the body.
      const customer = customerFor(req);
      if (!customer) return json(res, 401, { type: "unauthorized", message: "Unauthorized" });
      if (!customer.email) return json(res, 409, { type: "not_allowed", code: "no_email" });
      if (!emailConfirmed(customer)) {
        return json(res, 409, { type: "not_allowed", code: "email_not_confirmed" });
      }
      const request = (body.request ?? {}) as { answers?: Answers; picks?: Picks };
      const r = build(request.answers ?? {}, request.picks ?? {}) as unknown as {
        status: string;
        totals: { total: number };
      };
      if (r.status !== "ok") return json(res, 409, { code: "package_not_ready" });
      quoteEmails.push({ to: customer.email, locale: String(body.locale), total: r.totals.total });
      const [local = "", domain = ""] = customer.email.split("@");
      return json(res, 200, { sent_to: `${local.slice(0, 1)}…@${domain.slice(0, 1)}…` });
    }
    // The exact split wins over the old count + mount form.
    const quick = (body: Record<string, unknown>) => {
      const split = body.indoor !== undefined || body.outdoor !== undefined;
      const n = Number(body.cameras);
      const mount = body.mount;
      const indoor = split
        ? Number(body.indoor ?? 0)
        : mount === "outdoor"
          ? 0
          : mount === "indoor"
            ? n
            : Math.ceil(n / 2);
      const outdoor = split ? Number(body.outdoor ?? 0) : n - indoor;
      const { place, has_recorder, recorder_channels, colour_at_night, audio, priorities } =
        body as Answers;
      return build({
        place: String(place),
        cameras: { indoor, outdoor },
        has_recorder,
        recorder_channels,
        colour_at_night,
        audio,
        priorities,
      });
    };
    if (url.pathname === "/store/builder/cctv/quick-quote") return json(res, 200, quick(body));
    // Several at once (issue 1582): the hub's ready-made packages.
    if (url.pathname === "/store/builder/cctv/quick-quotes") {
      const requests = (body.requests ?? []) as Record<string, unknown>[];
      return json(res, 200, { results: requests.map(quick) });
    }
    json(res, 404, { type: "not_found", message: "not found" });
  });
  return true;
}
