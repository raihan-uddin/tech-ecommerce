// CCTV Package Builder stand-in (contract: packages/clients/src/builder.ts, issue 551) for the
// storefront e2e (package-builder.spec.ts). Not the engine: a fixed, predictable package from
// fixture products the cart mock sells, so the pages and their cart add can be tested.
// - cameras: prod_2 indoors, prod_3 outdoors; recorder: prod_31 (8 ports) up to 8 cameras, else
//   prod_30 (16 ports). A recorder pick that is too small gives a blocking check with its fix.
// - place "warehouse": an `ok` package with one sold-out camera, so the cart refuses that line.
// - place "other": `incomplete` (no camera in stock), with Request product / Ask an engineer.
// - `seen_prices` that differ from today's give a `price_changed` warning.
// - Always a `margin` warning, which the storefront must never show.
// Off (404) unless the published theme has `flags.package_builder: true`, like the backend.
import type { IncomingMessage, ServerResponse } from "node:http";
import { products } from "./fixtures.ts";

const msg = (en: string, bn = "") => ({ en, bn });

function part(i: number) {
  const p = products[i]!;
  const v = p.variants[0]!;
  return {
    id: v.id,
    title: p.title,
    path: `/${p.handle}`,
    price: v.calculated_price.calculated_amount,
  };
}

const CAM_IN = 2;
const CAM_OUT = 3;
const NVR_8 = 31;
const NVR_16 = 30;
/** Out of stock in the cart mock (prod_0). */
const SOLD_OUT = 0;
const INSTALL_BAND = 2500;

interface Answers {
  place?: string;
  cameras?: { indoor?: number; outdoor?: number };
  system?: string;
}

function build(
  answers: Answers,
  picks: { recorder?: { variant_id?: string } } = {},
  seen: Record<string, number> = {},
) {
  const indoor = Math.max(0, Number(answers.cameras?.indoor ?? 0));
  const outdoor = Math.max(0, Number(answers.cameras?.outdoor ?? 0));
  const total = indoor + outdoor;
  const checks: Record<string, unknown>[] = [];
  const lines: Record<string, unknown>[] = [];
  const line = (role: string, i: number, quantity: number, auto: boolean) => {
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
    });
  };
  const incomplete = answers.place === "other";
  if (!incomplete) {
    if (indoor) line("camera", CAM_IN, indoor, false);
    if (outdoor) line("camera", CAM_OUT, outdoor, false);
    // A part sold out between pricing and the cart add: the cart refuses it (all or nothing).
    if (answers.place === "warehouse") line("camera", SOLD_OUT, 1, false);
  } else {
    checks.push({
      id: "missing_part",
      level: "block",
      message: msg("No camera in stock for this place."),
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
  if (!incomplete) line("recorder", recorder, 1, !picks.recorder);
  if (!incomplete && recorder === NVR_8 && total > 8) {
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
  } else if (!incomplete) {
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
        message: msg(`${l.title as string}: the price changed.`),
        price_change: { from: was, to: l.unit_price },
      });
    }
  }
  checks.push({ id: "margin", level: "warn", message: msg("STAFF ONLY margin below minimum") });
  const items = lines.reduce((n, l) => n + (l.total as number), 0);
  const blocked = checks.some((c) => c.level === "block");
  return {
    builder: "cctv",
    status: incomplete ? "incomplete" : blocked ? "blocked" : "ok",
    answers: { ...answers, system: answers.system ?? "ip" },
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
    storage: incomplete
      ? null
      : { days_continuous: 14, days_motion: 30, disk_tb: 2, assumed_bitrate_kbps: 2048 },
    installation: {
      mode: incomplete ? "survey" : "band",
      amount: incomplete ? null : INSTALL_BAND,
      extras: [],
      quoted_separately: [],
    },
    totals: {
      currency: "BDT",
      items,
      installation: incomplete ? 0 : INSTALL_BAND,
      total: items + (incomplete ? 0 : INSTALL_BAND),
    },
    actions: incomplete ? ["request_product", "ask_engineer"] : [],
    quote: {
      priced_at: new Date().toISOString(),
      note: msg(
        "Prices and stock are confirmed when you place the order.",
        "অর্ডার করার সময় দাম ও স্টক নিশ্চিত করা হয়।",
      ),
    },
  };
}

/** The builder routes; true when it answered. `on`: the published theme's switch. */
export function handleBuilder(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  on: boolean,
  json: (res: ServerResponse, status: number, body: unknown) => void,
): boolean {
  if (!url.pathname.startsWith("/store/builder/")) return false;
  if (!on) {
    json(res, 404, { type: "not_found", message: "not found" });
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
    if (url.pathname === "/store/builder/cctv/evaluate") {
      return json(
        res,
        200,
        build(body.answers as Answers, body.picks as never, body.seen_prices as never),
      );
    }
    if (url.pathname === "/store/builder/cctv/quick-quote") {
      const n = Number(body.cameras);
      const mount = body.mount;
      const indoor = mount === "outdoor" ? 0 : mount === "indoor" ? n : Math.ceil(n / 2);
      return json(
        res,
        200,
        build({ place: String(body.place), cameras: { indoor, outdoor: n - indoor } }),
      );
    }
    json(res, 404, { type: "not_found", message: "not found" });
  });
  return true;
}
