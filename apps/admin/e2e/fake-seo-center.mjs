// SEO & growth (issue 587) for e2e/fake-medusa.mjs: the SEO Center's routes as
// apps/backend/src/api/admin/seo/* answer them. Reads need content.view, the buttons
// content.publish, as the route table. "Send all pages" is refused within the hour (429) and
// while IndexNow is off (409). `/fake/seo-center {indexNowOff: true}` switches IndexNow off.

const SITE = "https://shop.example";
const now = () => new Date().toISOString();
const dhakaDay = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date());

let state;
/** The writes in order ("POST /admin/seo/indexnow"), for the e2e. */
let writes = [];

export function resetSeoCenter() {
  writes = [];
  state = {
    indexNowOn: true,
    issues: {
      generated_at: null,
      complete: false,
      last_outcome: "never",
      last_run_at: null,
      counts: {},
      total: 0,
    },
    sitemaps: {
      generated_at: "2027-01-01T04:00:00.000Z",
      complete: true,
      last_outcome: "success",
      last_run_at: "2027-01-01T04:00:00.000Z",
      en: 1204,
      bn: 380,
      files: [
        { path: "/sitemap/products.xml", urls: 1100, ok: true },
        { path: "/bn/sitemap/products.xml", urls: 380, ok: true },
        { path: "/sitemap/categories.xml", urls: 104, ok: true },
      ],
    },
    log: {
      day: dhakaDay(),
      count: 12,
      last_at: "2027-01-01T05:10:00.000Z",
      last_status: 202,
      last_urls: 2,
    },
  };
}
resetSeoCenter();

export function setSeoCenterFake(body) {
  if ("indexNowOff" in body) state.indexNowOn = !body.indexNowOff;
}

export const seoCenterWrites = () => writes;

const forbidden = [403, { type: "not_allowed", message: "Your role does not allow this." }];

export function seoCenterRoute(req, url, body, { me }) {
  const path = url.pathname;
  const paths = [
    "/admin/seo/issues",
    "/admin/seo/issues/run",
    "/admin/seo/sitemaps",
    "/admin/seo/indexnow",
    "/admin/seo/feeds",
  ];
  if (!paths.includes(path)) return null;
  const can = (k) => (me.permissions ?? []).includes(k);
  if (req.method === "GET") {
    if (!can("content.view")) return forbidden;
    if (path === "/admin/seo/issues") {
      return [200, { ...state.issues, count: 0, limit: 1, offset: 0, rows: [] }];
    }
    if (path === "/admin/seo/sitemaps") return [200, { ...state.sitemaps, site_url: SITE }];
    if (path === "/admin/seo/indexnow") {
      return [
        200,
        {
          enabled: state.indexNowOn,
          key_url: state.indexNowOn ? `${SITE}/0123456789abcdef.txt` : null,
          log: state.log,
        },
      ];
    }
    if (path === "/admin/seo/feeds") {
      return [
        200,
        {
          available: true,
          site_url: SITE,
          included: 940,
          excluded: { no_photo: 31, call_for_price: 12, no_price: 0 },
          shipping: "shown",
          inside: 80,
          outside: 150,
        },
      ];
    }
    return null;
  }
  if (req.method !== "POST") return null;
  if (!can("content.publish")) return forbidden;
  if (Object.keys(body ?? {}).length) return [400, { message: "No body." }];
  writes.push(`POST ${path}`);
  if (path === "/admin/seo/issues/run") {
    const counts = { missing_meta: 18, missing_alt: 20, mistaken_noindex: 1 };
    state.issues = {
      generated_at: now(),
      complete: true,
      last_outcome: "success",
      last_run_at: now(),
      counts,
      total: 39,
    };
    return [200, state.issues];
  }
  if (path === "/admin/seo/sitemaps") {
    state.sitemaps = { ...state.sitemaps, generated_at: now(), last_run_at: now(), en: 1210 };
    return [200, { ...state.sitemaps, site_url: SITE }];
  }
  if (path === "/admin/seo/indexnow") {
    if (!state.indexNowOn) {
      return [409, { type: "not_allowed", message: "IndexNow is not set up." }];
    }
    const last = state.log.last_submit_all_at;
    if (last && Date.now() - Date.parse(last) < 3_600_000) {
      return [429, { type: "not_allowed", message: "All pages were sent less than an hour ago." }];
    }
    state.log = {
      ...state.log,
      count: state.log.count + 1584,
      last_at: now(),
      last_status: 200,
      last_urls: 1584,
      last_submit_all_at: now(),
    };
    return [200, { urls: 1584, sent: 1584, status: 200 }];
  }
  return null;
}
