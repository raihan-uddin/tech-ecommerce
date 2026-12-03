// Photo enrichment CLI (#65 data part).
//   pnpm --filter @technova/catalogue-import run photos worklist --client <id>
//   pnpm --filter @technova/catalogue-import run photos fetch --client <id> --id <erp_id> --page <url> [--image <url>]
//   pnpm --filter @technova/catalogue-import run photos record --client <id> --id <erp_id> --status <status> [--page <url>] --note "…"
// The worklist is published products that need a photo and have a brand + model number, ordered by
// ERP sales (120 days), then category leaders. Images go to the client's git-ignored photo folder;
// every attempt is logged in clients/<id>/import/photo-sources.csv (no prices).
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import type { MergedProduct } from "./merge.ts";
import {
  findImage,
  findModelImage,
  imageExt,
  looksBlocked,
  pageHasModel,
  readSources,
  robotsAllows,
  upsertSource,
  USER_AGENT,
  worklist,
  type PhotoSource,
  type PhotoStatus,
} from "./photos.ts";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const abs = (p: string) => (isAbsolute(p) ? p : join(repoRoot, p));

async function get(url: string): Promise<Response> {
  return fetch(url, { headers: { "user-agent": USER_AGENT }, redirect: "follow" });
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      client: { type: "string", default: process.env.CLIENT },
      id: { type: "string" },
      page: { type: "string" },
      image: { type: "string" },
      status: { type: "string" },
      note: { type: "string", default: "" },
      "photo-dir": { type: "string" },
      limit: { type: "string", default: "50" },
    },
  });
  const [command] = positionals;
  const client = values.client;
  if (!client) throw new Error("Pass --client <id>");
  const cfg = JSON.parse(readFileSync(abs(`clients/${client}/import/import.json`), "utf8")) as {
    outDir: string;
    photoDirs: string[];
  };
  const photoDir = abs(values["photo-dir"] ?? cfg.photoDirs[0]!);
  const sourcesPath = abs(`clients/${client}/import/photo-sources.csv`);
  const sources = existsSync(sourcesPath) ? readSources(readFileSync(sourcesPath, "utf8")) : [];
  const merged = JSON.parse(readFileSync(abs(`${cfg.outDir}/catalogue_merged.json`), "utf8")) as {
    products: MergedProduct[];
  };
  const byId = new Map(merged.products.map((p) => [p.erp_id, p]));
  const today = new Date().toISOString().slice(0, 10);

  const save = (
    p: MergedProduct,
    status: PhotoStatus,
    page: string,
    image: string,
    note: string,
  ) => {
    const row: PhotoSource = {
      erp_id: p.erp_id,
      brand: p.brand?.name ?? "",
      model_number: p.model_number ?? "",
      status,
      source_page: page,
      image_url: image,
      retrieved_on: today,
      note,
    };
    writeFileSync(sourcesPath, upsertSource(sources, row));
    console.log(`${p.erp_id} ${p.model_number}: ${status}${note ? ` (${note})` : ""}`);
  };

  if (command === "worklist") {
    const done = new Set(sources.filter((s) => s.status === "downloaded").map((s) => s.erp_id));
    const tried = new Map(sources.map((s) => [s.erp_id, s.status]));
    const list = worklist(merged.products, done).slice(0, Number(values.limit));
    for (const p of list) {
      console.log(
        [
          p.erp_id,
          p.brand!.name,
          p.model_number,
          p.category.handle,
          tried.get(p.erp_id) ?? "",
        ].join("\t"),
      );
    }
    return;
  }

  const p = byId.get(Number(values.id));
  if (!p) throw new Error(`Unknown --id ${values.id}`);
  if (command === "record") {
    if (!values.status) throw new Error("record needs --status");
    save(p, values.status as PhotoStatus, values.page ?? "", "", values.note);
    return;
  }
  if (command !== "fetch") throw new Error("Command: worklist | fetch | record");
  if (!values.page) throw new Error("fetch needs --page <product page url>");
  if (!p.model_number) throw new Error("Product has no model number");
  const page = new URL(values.page);
  // robots.txt of a host; a missing or 4xx robots.txt allows everything (RFC 9309).
  const allowed = async (url: URL) => {
    const robots = await get(`${url.origin}/robots.txt`);
    return robotsAllows(robots.ok ? await robots.text() : "", url.pathname);
  };
  const pause = () => new Promise((r) => setTimeout(r, 1500)); // polite: at most one request per 1.5 s
  if (!(await allowed(page))) {
    save(p, "robots_disallowed", page.toString(), "", values.note);
    return;
  }
  await pause();
  const res = await get(page.toString());
  const html = await res.text();
  if (looksBlocked(res.status, html)) {
    save(p, "blocked", page.toString(), "", `HTTP ${res.status}`);
    return;
  }
  if (!pageHasModel(html, p.model_number)) {
    save(p, "model_not_on_page", page.toString(), "", values.note);
    return;
  }
  const og = findImage(html, page.toString());
  const imageUrl =
    values.image ??
    (og && !/logo|share/i.test(og) ? og : findModelImage(html, page.toString(), p.model_number));
  // A share/logo image is not a product photo; pass the product image with --image instead.
  if (!imageUrl || /logo|share/i.test(imageUrl)) {
    save(p, "no_image", page.toString(), imageUrl ?? "", "no product image in page metadata");
    return;
  }
  await pause();
  if (!(await allowed(new URL(imageUrl)))) {
    save(p, "robots_disallowed", page.toString(), imageUrl, "image host robots.txt disallows");
    return;
  }
  await pause();
  const img = await get(imageUrl);
  const bytes = new Uint8Array(await img.arrayBuffer());
  const ext = img.ok ? imageExt(bytes) : null;
  if (!ext || bytes.length < 5000) {
    save(
      p,
      looksBlocked(img.status, "") ? "blocked" : "no_image",
      page.toString(),
      imageUrl,
      `image HTTP ${img.status}`,
    );
    return;
  }
  mkdirSync(photoDir, { recursive: true });
  for (const f of readdirSync(photoDir)) {
    if (f.replace(/\.[^.]+$/, "") === String(p.erp_id))
      throw new Error(`Photo exists already: ${f}`);
  }
  writeFileSync(join(photoDir, `${p.erp_id}.${ext}`), bytes);
  save(p, "downloaded", page.toString(), imageUrl, values.note);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
