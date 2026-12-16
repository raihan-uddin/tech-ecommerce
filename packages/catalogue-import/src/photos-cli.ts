// Photo enrichment CLI (#65 data part).
//   pnpm --filter @technova/catalogue-import run photos worklist --client <id>
//   pnpm --filter @technova/catalogue-import run photos fetch --client <id> --id <erp_id> --page <url> [--image <url>] [--retry-blocked-host] [--verified]
//   pnpm --filter @technova/catalogue-import run photos research-images --client <id> [--limit <n>]
// --verified (needs --image): the operator read the rendered product page and the model is on it, but
// the raw HTML has no model text (script-built pages) or the product has no model number. The host
// guards, the robots check and the photo log still apply.
// Never the client's own website (client.json domains). Never a host that forbids automated
// access: `neverFetchHosts` in import.json, hosts logged as blocked, image hosts whose robots.txt
// disallowed an image. research-images fetches trusted research `image_url`s once each (a logged
// attempt is never repeated); every download still needs the visual check.
//   pnpm --filter @technova/catalogue-import run photos record --client <id> --id <erp_id> --status <status> [--page <url>] [--image <url>] --note "…"
// The worklist is published products that need a photo and have a brand + model number, ordered by
// ERP sales (120 days), then category leaders. Images go to the client's git-ignored photo folder;
// every attempt is logged in clients/<id>/import/photo-sources.csv (no prices).
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { loadClient } from "@technova/clients";
import { resolveImport } from "@technova/clients/import-config";
import type { MergedProduct } from "./merge.ts";
import {
  blockedHostsOf,
  isBlockedHost,
  findImage,
  findModelImage,
  imageExt,
  looksBlocked,
  pageHasModel,
  readSources,
  researchImageWorklist,
  GuardedFetcher,
  upsertSource,
  worklist,
  type PhotoSource,
  type PhotoStatus,
} from "./photos.ts";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const abs = (p: string) => (isAbsolute(p) ? p : join(repoRoot, p));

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
      "retry-blocked-host": { type: "boolean", default: false },
      verified: { type: "boolean", default: false },
    },
  });
  const [command] = positionals;
  const client = values.client;
  if (!client) throw new Error("Pass --client <id>");
  const source = resolveImport(client);
  const cfg = source.config as {
    outDir: string;
    photoDirs: string[];
    neverFetchHosts?: string[];
  };
  const photoDir = abs(values["photo-dir"] ?? cfg.photoDirs[0]!);
  const sourcesPath = join(source.dir, "photo-sources.csv");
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
    const text = upsertSource(sources, row);
    writeFileSync(sourcesPath, text);
    // Keep the in-memory log current: research-images saves many rows in one run.
    sources.splice(0, sources.length, ...readSources(text));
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

  // Hosts that forbid automated access are refused before any request, unless
  // --retry-blocked-host (B3); the configured list always applies.
  const blockedHosts = values["retry-blocked-host"]
    ? new Set((cfg.neverFetchHosts ?? []).map((h) => h.toLowerCase()))
    : blockedHostsOf(sources, cfg.neverFetchHosts ?? []);
  const fetcher = new GuardedFetcher({ clientDomains: loadClient(client).domains, blockedHosts });
  // Refusals that are operator errors (client site, known-blocked host) are not logged as attempts.
  const guarded = async (p: MergedProduct, page: string, url: string, image: string) => {
    const r = await fetcher.get(url);
    if (r.ok) return r;
    if (r.status === "client_domain" || r.status === "blocked_host") {
      throw new Error(`Refused ${r.url.hostname}: ${r.note}`);
    }
    save(
      p,
      r.status === "redirect_limit" ? "blocked" : "robots_disallowed",
      page,
      image,
      `${r.url.hostname}: ${r.note}`,
    );
    return null;
  };
  /** Download one image to `<erp_id>.<ext>` in the photo folder and log it. */
  const download = async (p: MergedProduct, page: string, imageUrl: string, note: string) => {
    const imgRes = await guarded(p, page, imageUrl, imageUrl);
    if (!imgRes) return;
    const img = imgRes.res;
    const bytes = new Uint8Array(await img.arrayBuffer());
    const ext = img.ok ? imageExt(bytes) : null;
    if (!ext || bytes.length < 5000) {
      save(
        p,
        looksBlocked(img.status, "") ? "blocked" : "no_image",
        page,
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
    save(p, "downloaded", page, imageUrl, note);
  };

  if (command === "research-images") {
    const list = researchImageWorklist(merged.products, sources).slice(0, Number(values.limit));
    let skipped = 0;
    for (const p of list) {
      const url = new URL(p.photo.manufacturer_url!);
      // A host that forbids automated access is skipped without a request, and logged once.
      if (isBlockedHost(url.hostname, blockedHosts)) {
        // No source page: only the image host is blocked, not the maker's product pages.
        save(
          p,
          "blocked",
          "",
          url.toString(),
          `${url.hostname} forbids automated access: skipped, not fetched`,
        );
        skipped++;
        continue;
      }
      await download(
        p,
        p.content?.source_url ?? "",
        url.toString(),
        "research image_url; visual check pending",
      );
    }
    console.log(`${list.length} research images: ${skipped} skipped (blocked host)`);
    return;
  }

  const p = byId.get(Number(values.id));
  if (!p) throw new Error(`Unknown --id ${values.id}`);
  if (command === "record") {
    if (!values.status) throw new Error("record needs --status");
    save(p, values.status as PhotoStatus, values.page ?? "", values.image ?? "", values.note);
    return;
  }
  if (command !== "fetch") throw new Error("Command: worklist | fetch | record | research-images");
  if (!values.page) throw new Error("fetch needs --page <product page url>");
  if (values.verified && !values.image) throw new Error("--verified needs --image <url>");
  if (!p.model_number && !values.verified) throw new Error("Product has no model number");
  const page = new URL(values.page);
  const pageRes = await guarded(p, page.toString(), page.toString(), "");
  if (!pageRes) return;
  const res = pageRes.res;
  const html = await res.text();
  if (looksBlocked(res.status, html)) {
    save(p, "blocked", page.toString(), "", `HTTP ${res.status}`);
    return;
  }
  if (!values.verified && !pageHasModel(html, p.model_number!)) {
    save(p, "model_not_on_page", page.toString(), "", values.note);
    return;
  }
  const og = findImage(html, page.toString());
  const imageUrl =
    values.image ??
    (og && !/logo|share/i.test(og) ? og : findModelImage(html, page.toString(), p.model_number!));
  // A share/logo image is not a product photo; pass the product image with --image instead.
  if (!imageUrl || /logo|share/i.test(imageUrl)) {
    save(p, "no_image", page.toString(), imageUrl ?? "", "no product image in page metadata");
    return;
  }
  await download(p, page.toString(), imageUrl, values.note);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
