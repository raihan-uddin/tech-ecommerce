// Post-deploy warm-up (issue 1455), run by deploy.sh inside the medusa-server container:
//
//   node --input-type=module - <base> <host> [categories] [products] [info: true] < warm-up.mjs
//
// GETs, one at a time: /, /bn, one made-up path (a 404), the info pages when the shop reads them from
// the CMS (issue 586: deploy.sh has just dropped the ones of the release), then the first <categories> category pages
// and <products> product pages listed in the sitemaps. The 404 (issue 1482): live, the first
// not-found render after a deploy took about 20 s and later ones 0.5 s; requesting one here pays
// that once, before a shopper or a crawler does. It is rendered per request and leaves no cache
// entry. The sitemap index (/sitemap.xml) names the child sitemaps; the
// ones whose file name says "categor" or "product" are read. A sitemap may take a while on a
// fresh container (it reads the whole catalogue), so it gets SITEMAP_TIMEOUT_MS; a page gets
// PAGE_TIMEOUT_MS. Every line is logged; nothing here can fail the deploy (exit code 0).

import { request } from "node:http";

const SITEMAP_TIMEOUT_MS = 60_000;
const PAGE_TIMEOUT_MS = 10_000;

/** Every <loc> of a sitemap or sitemap index, in order. */
export function locs(xml) {
  return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);
}

/** The child sitemaps to read: [categories, products] URLs from the index ("" when missing). */
export function childSitemaps(indexXml) {
  const children = locs(indexXml);
  const pick = (word) =>
    children.find((u) => new URL(u).pathname.toLowerCase().includes(word)) ?? "";
  return [pick("categor"), pick("product")];
}

/** A path no shop has: warms the not-found render (issue 1482). */
export const NOT_FOUND_PATH = "/deploy-warm-up-not-found";

/** Every info page, EN and BN, also those the sitemap leaves out because staff unpublished them. */
export const INFO_PATHS = [
  "/about",
  "/contact",
  "/delivery",
  "/how-to-buy",
  "/warranty",
  "/terms",
  "/privacy",
  "/returns",
  "/refund",
  "/payment-terms",
  "/emi-terms",
  "/reward-points",
  "/cookie-policy",
  "/corporate-sales",
  "/track-order",
  "/help",
  "/faq",
].flatMap((path) => [path, `/bn${path}`]);

/** The paths to warm, from the two child sitemaps' XML. */
export function warmPaths(categoriesXml, productsXml, nCategories, nProducts, info = false) {
  const paths = (xml, n) =>
    locs(xml)
      .slice(0, n)
      .map((u) => new URL(u).pathname);
  return [
    "/",
    "/bn",
    NOT_FOUND_PATH,
    ...(info ? INFO_PATHS : []),
    ...paths(categoriesXml, nCategories),
    ...paths(productsXml, nProducts),
  ];
}

/**
 * GET through Caddy with the shop's Host: status, time and body (never throws). node:http, not
 * fetch: fetch drops a Host header (a forbidden header), so Caddy matched no site and answered an
 * empty 200 at once for every path. That is why v0.25.0's warm-up warmed nothing.
 */
function get(base, host, path, timeoutMs) {
  const t = Date.now();
  const url = new URL(path, base);
  return new Promise((resolve) => {
    let settled = false;
    const done = (status, body = "") => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ status: String(status), ms: Date.now() - t, body });
    };
    const req = request(
      {
        host: url.hostname,
        port: url.port,
        path: url.pathname + url.search,
        headers: { host, "user-agent": "deploy-warm-up" },
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          done(
            res.statusCode,
            res.statusCode === 200 ? Buffer.concat(chunks).toString("utf8") : "",
          ),
        );
        res.on("error", (e) => done(`error ${e.code ?? e.name}`));
      },
    );
    const timer = setTimeout(() => {
      done("error timeout");
      req.destroy();
    }, timeoutMs);
    req.on("error", (e) => done(`error ${e.code ?? e.name}`));
    req.end();
  });
}

export async function warmUp(base, host, nCategories, nProducts, log = console.log, info = false) {
  const sitemap = async (path) => {
    if (!path) return "";
    const r = await get(base, host, path, SITEMAP_TIMEOUT_MS);
    log(`  sitemap ${path} → ${r.status} in ${r.ms} ms, ${locs(r.body).length} URLs`);
    return r.body;
  };
  const index = await sitemap("/sitemap.xml");
  const [categories, products] = childSitemaps(index).map((u) => (u ? new URL(u).pathname : ""));
  const list = warmPaths(
    await sitemap(categories),
    await sitemap(products),
    nCategories,
    nProducts,
    info,
  );
  for (const path of list) {
    const r = await get(base, host, path, PAGE_TIMEOUT_MS);
    log(`  warm ${path} → ${r.status} in ${r.ms} ms`);
  }
  return list;
}

// Run from stdin (`node -`), as deploy.sh does; a test imports the functions instead.
if (process.argv[1] === "-") {
  const [base, host, nCategories = "10", nProducts = "20", info] = process.argv.slice(2);
  await warmUp(base, host, Number(nCategories), Number(nProducts), console.log, info === "true");
}
