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

/** robots.txt rules for `User-agent: *` (and our agent): is this path allowed? Longest match wins. */
export function robotsAllows(robots: string, path: string): boolean {
  let applies = false;
  let inGroup = false;
  const rules: { allow: boolean; prefix: string }[] = [];
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const value = m[2]!.trim();
    if (key === "user-agent") {
      if (!inGroup) applies = false;
      inGroup = true;
      if (value === "*" || USER_AGENT.toLowerCase().startsWith(value.toLowerCase())) applies = true;
    } else {
      inGroup = false;
      if (applies && (key === "allow" || key === "disallow") && value) {
        rules.push({ allow: key === "allow", prefix: value });
      }
    }
  }
  // `*` matches any run of characters and a trailing `$` anchors the end (RFC 9309 §2.2.3).
  const matches = (rule: string) => {
    const body = rule.endsWith("$") ? rule.slice(0, -1) : rule;
    const re = body.replace(/[.+?^{}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
    return new RegExp(`^${re}${rule.endsWith("$") ? "$" : ""}`).test(path);
  };
  const match = rules
    .filter((r) => matches(r.prefix))
    .sort((a, b) => b.prefix.length - a.prefix.length)[0];
  return match ? match.allow : true;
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
