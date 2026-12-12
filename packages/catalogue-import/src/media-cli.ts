// Product photos for R2 (#65).
//   pnpm --filter @technova/catalogue-import run media build  --client <id> [--dry-run]
//   pnpm --filter @technova/catalogue-import run media upload --client <id> [--dry-run]
// build: the checked photos in the client's photo folders → AVIF/WebP/JPEG web sizes in
//   <outDir>/media/ and <outDir>/media-manifest.json (both git-ignored). Never downloads.
//   More angles of a product: `<erp_id>-2.<ext>`, `<erp_id>-3.<ext>`… beside its main photo.
// upload: sends the files the bucket lacks to R2 (S3 API). Needs S3_ENDPOINT, S3_BUCKET,
//   S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY (docs/architecture/environments.md §3.1).
// Both are idempotent: keys carry a hash of the source photo, so a re-run makes and sends nothing new.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { resolveImport } from "@technova/clients/import-config";
import sharp from "sharp";
import { parseCsv } from "./csv.ts";
import {
  altText,
  FORMATS,
  objectKey,
  photoSources,
  productsWithPhotos,
  sourceHash,
  uploadMissing,
  widthsFor,
  type Format,
  type Manifest,
  type ManifestFile,
  type ManifestImage,
  type ObjectStore,
} from "./media.ts";
import type { MergedProduct } from "./merge.ts";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const abs = (p: string) => (isAbsolute(p) ? p : join(repoRoot, p));

type Sharp = ReturnType<typeof sharp>;

function encode(img: Sharp, format: Format): Sharp {
  if (format === "avif") return img.avif({ quality: 55 });
  if (format === "webp") return img.webp({ quality: 80 });
  return img.jpeg({ quality: 82, mozjpeg: true });
}

async function build(
  outDir: string,
  products: MergedProduct[],
  cats: Map<string, string>,
  dryRun: boolean,
) {
  const mediaDir = abs(`${outDir}/media`);
  const manifest: Manifest = { products: [] };
  let made = 0;
  let kept = 0;
  const dirFiles = new Map<string, string[]>();
  for (const p of productsWithPhotos(products)) {
    const dir = dirname(abs(p.photo.local!));
    if (!dirFiles.has(dir)) dirFiles.set(dir, readdirSync(dir));
    const images: ManifestImage[] = [];
    for (const [i, source] of photoSources(p.photo.local!, dirFiles.get(dir)!).entries()) {
      const rank = i + 1;
      const bytes = readFileSync(abs(source));
      const hash = sourceHash(bytes);
      // White background: transparent PNGs look the same in every format, JPEG included.
      const base = sharp(bytes).rotate().flatten({ background: "#ffffff" });
      const meta = await sharp(bytes).rotate().metadata();
      const files: ManifestFile[] = [];
      for (const w of widthsFor(Math.max(meta.width, meta.height))) {
        for (const format of FORMATS) {
          const key = objectKey(p.handle, rank, hash, w, format);
          const path = join(mediaDir, key);
          if (existsSync(path)) {
            const m = await sharp(path).metadata();
            files.push({ key, format, width: m.width, height: m.height });
            kept++;
            continue;
          }
          const resized = base
            .clone()
            .resize({ width: w, height: w, fit: "inside", withoutEnlargement: true });
          if (dryRun) {
            const scale = Math.min(1, w / Math.max(meta.width, meta.height));
            files.push({
              key,
              format,
              width: Math.round(meta.width * scale),
              height: Math.round(meta.height * scale),
            });
          } else {
            mkdirSync(dirname(path), { recursive: true });
            const info = await encode(resized, format).toFile(path);
            files.push({ key, format, width: info.width, height: info.height });
          }
          made++;
        }
      }
      const jpgs = files.filter((f) => f.format === "jpg").sort((a, b) => a.width - b.width);
      images.push({
        rank,
        alt: altText(p, cats.get(p.category.handle) ?? ""),
        source,
        source_hash: hash,
        url_key: jpgs.at(-1)!.key,
        thumbnail_key: jpgs[0]!.key,
        files,
      });
    }
    manifest.products.push({
      erp_id: p.erp_id,
      external_id: p.external_id,
      handle: p.handle,
      images,
    });
  }
  const manifestPath = abs(`${outDir}/media-manifest.json`);
  const rel = relative(repoRoot, manifestPath);
  if (dryRun) console.log(`[dry-run] would write ${rel}`);
  else writeFileSync(manifestPath, JSON.stringify(manifest, null, 1) + "\n");
  const all = manifest.products.flatMap((p) => p.images);
  const files = all.reduce((n, i) => n + i.files.length, 0);
  console.log(
    `${dryRun ? "[dry-run] " : ""}${manifest.products.length} products with a photo, ` +
      `${all.length} photos, ${files} files: ` +
      `${made} ${dryRun ? "to make" : "made"}, ${kept} already made`,
  );
}

function r2Store(): ObjectStore | null {
  const { S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } = process.env;
  if (!S3_ENDPOINT || !S3_BUCKET || !S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY) return null;
  const clientPromise = import("@aws-sdk/client-s3").then((s3) => ({
    s3,
    client: new s3.S3Client({
      region: "auto",
      endpoint: S3_ENDPOINT,
      credentials: { accessKeyId: S3_ACCESS_KEY_ID, secretAccessKey: S3_SECRET_ACCESS_KEY },
    }),
  }));
  return {
    async list(prefix) {
      const { s3, client } = await clientPromise;
      const keys = new Set<string>();
      let token: string | undefined;
      do {
        const page = await client.send(
          new s3.ListObjectsV2Command({
            Bucket: S3_BUCKET,
            Prefix: prefix,
            ContinuationToken: token,
          }),
        );
        for (const o of page.Contents ?? []) if (o.Key) keys.add(o.Key);
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
      return keys;
    },
    async put(key, body, contentType) {
      const { s3, client } = await clientPromise;
      await client.send(
        new s3.PutObjectCommand({
          Bucket: S3_BUCKET,
          Key: key,
          Body: body,
          ContentType: contentType,
          // Safe: a key never changes content (it carries the source hash).
          CacheControl: "public, max-age=31536000, immutable",
        }),
      );
    },
  };
}

async function upload(outDir: string, dryRun: boolean) {
  const manifestPath = abs(`${outDir}/media-manifest.json`);
  if (!existsSync(manifestPath)) throw new Error("No media-manifest.json: run `media build` first");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Manifest;
  const all = manifest.products.flatMap((p) => p.images.flatMap((i) => i.files));
  const store = r2Store();
  if (!store) {
    if (!dryRun)
      throw new Error(
        "R2 is not configured: set S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY",
      );
    const bytes = all.reduce((n, f) => n + readFileSync(abs(`${outDir}/media/${f.key}`)).length, 0);
    console.log(
      `[dry-run] R2 not configured: ${all.length} files (${(bytes / 1e6).toFixed(1)} MB) for ` +
        `${manifest.products.length} products would upload`,
    );
    return;
  }
  const result = await uploadMissing(
    manifest,
    store,
    (key) => readFileSync(abs(`${outDir}/media/${key}`)),
    dryRun,
  );
  console.log(
    `${dryRun ? "[dry-run] " : ""}${result.existing} files already in the bucket; ` +
      `${result.uploaded.length} ${dryRun ? "would upload" : "uploaded"}`,
  );
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      client: { type: "string", default: process.env.CLIENT },
      "dry-run": { type: "boolean", default: false },
    },
  });
  const client = values.client;
  if (!client) throw new Error("Pass --client <id>");
  const source = resolveImport(client);
  const cfg = source.config as {
    outDir: string;
  };
  const dryRun = values["dry-run"];
  if (positionals[0] === "build") {
    const { products } = JSON.parse(
      readFileSync(abs(`${cfg.outDir}/catalogue_merged.json`), "utf8"),
    ) as { products: MergedProduct[] };
    const cats = new Map(
      parseCsv(readFileSync(join(source.dir, "categories.csv"), "utf8")).map((r) => [
        r.handle!,
        r.name_en!,
      ]),
    );
    await build(cfg.outDir, products, cats, dryRun);
  } else if (positionals[0] === "upload") await upload(cfg.outDir, dryRun);
  else throw new Error("Command: build | upload");
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
