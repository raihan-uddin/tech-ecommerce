// Photo enrichment (#65 data part): official product images from public manufacturer or
// distributor product pages, by exact model number. Honest user agent, robots.txt respected,
// no bot-protection bypass: a blocked site is recorded and skipped.
import { parseCsv } from "./csv.ts";
import type { MergedProduct } from "./merge.ts";
import { compactForm } from "./text.ts";

/** Category leaders come first after sales (owner, 3 Dec). */
const LEADERS = [
  "ip-camera",
  "hd-analog-camera",
  "wifi-camera",
  "ptz-camera",
  "4g-solar-camera",
  "nvr",
  "dvr-xvr",
  "hard-disk-storage",
  "poe-switch",
];

/**
 * Published products that need a photo and can be matched by exact model number (brand + model),
 * not yet downloaded; ordered by ERP sales (120 days), then category leaders, then ERP id.
 */
export function worklist(products: MergedProduct[], done: Set<number>): MergedProduct[] {
  const rank = (p: MergedProduct) => {
    const i = LEADERS.indexOf(p.category.handle);
    return i < 0 ? LEADERS.length : i;
  };
  return products
    .filter(
      (p) =>
        p.published && p.metadata.needs_photo && p.brand && p.model_number && !done.has(p.erp_id),
    )
    .sort((a, b) => b.sold_120d - a.sold_120d || rank(a) - rank(b) || a.erp_id - b.erp_id);
}

export const USER_AGENT =
  "technova-catalogue-import/0.1 (product photo sourcing; respects robots.txt)";

export type PhotoStatus =
  "downloaded" | "blocked" | "robots_disallowed" | "not_found" | "model_not_on_page" | "no_image";

export type PhotoSource = {
  erp_id: number;
  brand: string;
  model_number: string;
  status: PhotoStatus;
  source_page: string;
  image_url: string;
  retrieved_on: string;
  note: string;
};

const COLUMNS: (keyof PhotoSource)[] = [
  "erp_id",
  "brand",
  "model_number",
  "status",
  "source_page",
  "image_url",
  "retrieved_on",
  "note",
];

const csvCell = (v: string | number) => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function readSources(text: string): PhotoSource[] {
  return parseCsv(text).map((r) => ({
    erp_id: Number(r.erp_id),
    brand: r.brand ?? "",
    model_number: r.model_number ?? "",
    status: (r.status ?? "not_found") as PhotoStatus,
    source_page: r.source_page ?? "",
    image_url: r.image_url ?? "",
    retrieved_on: r.retrieved_on ?? "",
    note: r.note ?? "",
  }));
}

/** One row per ERP id (the latest wins), sorted by id, so the file diffs cleanly. */
export function upsertSource(rows: PhotoSource[], row: PhotoSource): string {
  const byId = new Map(rows.map((r) => [r.erp_id, r]));
  byId.set(row.erp_id, row);
  const sorted = [...byId.values()].sort((a, b) => a.erp_id - b.erp_id);
  return (
    [COLUMNS.join(","), ...sorted.map((r) => COLUMNS.map((c) => csvCell(r[c])).join(","))].join(
      "\n",
    ) + "\n"
  );
}

/**
 * Is `host` one of the blocked domains or a subdomain of one? A brand that blocks bots on its main
 * site is not fetched from its other hosts either (`hikvision.com` covers `assets.hikvision.com`).
 */
export function isBlockedHost(host: string, blocked: Set<string>): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  for (const d of blocked) if (h === d || h.endsWith(`.${d}`)) return true;
  return false;
}

/**
 * Hosts we never send a request to again: the client's configured list (hosts known to forbid
 * automated access), every host logged as `blocked`, and every image host whose robots.txt
 * disallowed an image.
 */
export function blockedHostsOf(sources: PhotoSource[], configured: string[]): Set<string> {
  const host = (u: string) => new URL(u).hostname.toLowerCase();
  return new Set([
    ...configured.map((h) => h.toLowerCase()),
    ...sources
      .filter((s) => s.status === "blocked")
      .flatMap((s) => [s.source_page, s.image_url])
      .filter(Boolean)
      .map(host),
    ...sources
      .filter((s) => s.status === "robots_disallowed" && s.image_url)
      .map((s) => host(s.image_url)),
  ]);
}

/**
 * Trusted research images still to fetch: not excluded, no own photo, high/medium research with an
 * `image_url`, and that URL never tried before (a logged attempt is never repeated).
 */
export function researchImageWorklist(
  products: MergedProduct[],
  sources: PhotoSource[],
): MergedProduct[] {
  const tried = new Set(sources.map((s) => `${s.erp_id} ${s.image_url}`));
  return products
    .filter(
      (p) =>
        p.status !== "excluded" &&
        !p.photo.local &&
        !!p.photo.manufacturer_url &&
        (p.research?.confidence === "high" || p.research?.confidence === "medium") &&
        !tried.has(`${p.erp_id} ${p.photo.manufacturer_url}`),
    )
    .sort((a, b) => b.sold_120d - a.sold_120d || a.erp_id - b.erp_id);
}

/** Our product token for robots.txt matching (RFC 9309 §2.2.1). */
export const PRODUCT_TOKEN = "technova-catalogue-import";

/**
 * Is `path` (pathname + search) allowed for us? RFC 9309: only the most specific group applies:
 * the group naming our product token, else the `*` group; groups are never merged, and an empty
 * `User-agent:` matches nobody. Within the group the longest matching rule wins, Allow on a tie.
 */
export function robotsAllows(robots: string, path: string): boolean {
  type Group = { agents: string[]; rules: { allow: boolean; prefix: string }[] };
  const groups: Group[] = [];
  let current: Group | null = null;
  let lastWasAgent = false;
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const value = m[2]!.trim();
    if (key === "user-agent") {
      if (!lastWasAgent || !current) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      if (value) current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (current && (key === "allow" || key === "disallow") && value) {
        current.rules.push({ allow: key === "allow", prefix: value });
      }
    }
  }
  const ours = groups.filter((g) => g.agents.some((a) => a !== "*" && PRODUCT_TOKEN.startsWith(a)));
  const star = groups.filter((g) => g.agents.includes("*"));
  // Several groups for the same agent are combined (RFC 9309 §2.2.1); ours beats `*`.
  const rules = (ours.length ? ours : star).flatMap((g) => g.rules);
  // `*` matches any run of characters and a trailing `$` anchors the end (RFC 9309 §2.2.3).
  const matches = (rule: string) => {
    const body = rule.endsWith("$") ? rule.slice(0, -1) : rule;
    const re = body.replace(/[.+?^{}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
    return new RegExp(`^${re}${rule.endsWith("$") ? "$" : ""}`).test(path);
  };
  const match = rules
    .filter((r) => matches(r.prefix))
    .sort((a, b) => b.prefix.length - a.prefix.length || Number(b.allow) - Number(a.allow))[0];
  return match ? match.allow : true;
}

/** Host equals, or is a subdomain of, one of the client's own domains (its current website). */
export function isClientHost(host: string, clientDomains: string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  return clientDomains.some((d) => {
    const dom = d.toLowerCase().replace(/^www\./, "");
    return h === dom || h.endsWith(`.${dom}`);
  });
}

export type GuardedResult =
  | { ok: true; res: Response; url: URL }
  | {
      ok: false;
      status: "client_domain" | "blocked_host" | "robots_disallowed" | "redirect_limit";
      url: URL;
      note: string;
    };

/**
 * All network access for photo sourcing goes through here:
 * - never the client's own website (B1), never a host already recorded as blocked (B3);
 * - robots.txt per host, cached for the session: 2xx parsed, 4xx = allow all, 5xx or a network
 *   error = disallow all (RFC 9309 §2.3.1); checked on pathname + search;
 * - redirects followed by hand (max 3), each Location checked again;
 * - an honest user agent and a pause before every request, robots.txt included.
 */
export type FetcherOptions = {
  clientDomains: string[];
  blockedHosts: Set<string>;
  pauseMs?: number;
  /** Injected in tests; defaults to fetch with our user agent. */
  get?: (url: string, redirect: "manual" | "follow") => Promise<Response>;
  sleep?: (ms: number) => Promise<void>;
};

export class GuardedFetcher {
  private robots = new Map<string, string | "disallow-all">();
  private last = 0;
  private readonly opts: FetcherOptions;
  constructor(opts: FetcherOptions) {
    this.opts = opts;
  }

  private async request(url: string, redirect: "manual" | "follow"): Promise<Response> {
    const pause = this.opts.pauseMs ?? 1500;
    const sleep = this.opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    const wait = this.last + pause - Date.now();
    if (wait > 0) await sleep(wait);
    this.last = Date.now();
    const get =
      this.opts.get ??
      ((u: string, r: "manual" | "follow") =>
        fetch(u, { headers: { "user-agent": USER_AGENT }, redirect: r }));
    return get(url, redirect);
  }

  private async robotsFor(url: URL): Promise<string | "disallow-all"> {
    const cached = this.robots.get(url.host);
    if (cached !== undefined) return cached;
    let value: string | "disallow-all";
    try {
      const res = await this.request(`${url.origin}/robots.txt`, "follow");
      if (res.status >= 500) value = "disallow-all";
      else if (res.status >= 400) value = "";
      else value = await res.text();
    } catch {
      value = "disallow-all";
    }
    this.robots.set(url.host, value);
    return value;
  }

  private refuse(url: URL): GuardedResult | null {
    if (isClientHost(url.hostname, this.opts.clientDomains)) {
      return {
        ok: false,
        status: "client_domain",
        url,
        note: "client's own website: never a source",
      };
    }
    if (isBlockedHost(url.hostname, this.opts.blockedHosts)) {
      return { ok: false, status: "blocked_host", url, note: "host already recorded as blocked" };
    }
    return null;
  }

  async get(target: string): Promise<GuardedResult> {
    let url = new URL(target);
    for (let hop = 0; hop <= 3; hop++) {
      const refused = this.refuse(url);
      if (refused) return refused;
      const robots = await this.robotsFor(url);
      if (robots === "disallow-all" || !robotsAllows(robots, url.pathname + url.search)) {
        return {
          ok: false,
          status: "robots_disallowed",
          url,
          note:
            robots === "disallow-all"
              ? "robots.txt unreachable (5xx/network): disallow all"
              : "robots.txt disallows",
        };
      }
      const res = await this.request(url.toString(), "manual");
      const location = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && location) {
        url = new URL(location, url);
        continue;
      }
      return { ok: true, res, url };
    }
    return { ok: false, status: "redirect_limit", url, note: "more than 3 redirects" };
  }
}

/** Signs of a bot challenge page: we stop, never try to get around it. */
export function looksBlocked(status: number, body: string): boolean {
  return (
    status === 403 ||
    status === 429 ||
    status === 503 ||
    /captcha|cf-chl|challenge-platform|access denied|are you a robot/i.test(body.slice(0, 20000))
  );
}

/** og:image (or twitter:image) from a product page, resolved against the page URL. */
export function findImage(html: string, pageUrl: string): string | null {
  for (const prop of ["og:image", "og:image:url", "twitter:image"]) {
    const re = new RegExp(
      `<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']+)["']|<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']${prop}["']`,
      "i",
    );
    const m = re.exec(html);
    const url = m?.[1] ?? m?.[2];
    if (url) return new URL(url, pageUrl).toString();
  }
  return null;
}

/**
 * Fallback when og:image is only a logo: an image URL on the page whose URL or label right after
 * it names the model (e.g. Uniview's `downFile('…png','IPC…_HD_Image_1.png')`). Dimension drawings
 * are skipped; a label with "image_1" or "main" wins.
 */
export function findModelImage(html: string, pageUrl: string, model: string): string | null {
  const m = compactForm(model);
  const hits: { url: string; score: number }[] = [];
  const re = /["'(]((?:https?:)?\/\/[^"'()\s]+?\.(?:png|jpe?g|webp))(?:\?[^"'()\s]*)?["')]/gi;
  for (let x = re.exec(html); x; x = re.exec(html)) {
    // The URL plus the text after it, up to the next URL (so labels never bleed into each other).
    const end = x.index + x[0].length;
    const next = html.slice(end, end + 120).search(/(?:https?:)?\/\//);
    const label = html.slice(x.index, next < 0 ? end + 120 : end + next);
    if (!compactForm(label).includes(m) || /dimension|drawing|logo/i.test(label)) continue;
    hits.push({
      url: new URL(x[1]!, pageUrl).toString(),
      score: /image_?1|main/i.test(label) ? 0 : 1,
    });
  }
  hits.sort((a, b) => a.score - b.score);
  return hits[0]?.url ?? null;
}

/** The exact model number appears on the page (punctuation-insensitive). */
export function pageHasModel(html: string, model: string): boolean {
  const text = compactForm(html.replace(/<[^>]+>/g, " "));
  const m = compactForm(model);
  return m.length >= 4 && text.includes(m);
}

/** File extension from the image bytes (JPEG, PNG, WebP), or null if it is not an image. */
export function imageExt(bytes: Uint8Array): "jpg" | "png" | "webp" | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "jpg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)
    return "png";
  if (
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  )
    return "webp";
  return null;
}
