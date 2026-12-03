// Copies clients/<CLIENT>/brand/ to public/brand/ before dev and build (output is git-ignored).
// Favicon PNGs and the OG image are generated from favicon.svg at build by
// src/app/[locale]/apple-icon.tsx and opengraph-image.tsx, so no PNG is kept in git.
import { cpSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { brandDir, loadSite } from "../src/lib/site-load.ts";

const site = loadSite();
const out = fileURLToPath(new URL("../public/brand/", import.meta.url));
rmSync(out, { recursive: true, force: true });
cpSync(brandDir(site.id), out, { recursive: true });
console.log(`brand: copied clients/${site.id}/brand -> public/brand`);
