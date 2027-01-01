// SEO & growth (issue 587) for e2e/fake-medusa.mjs: the SEO Center's routes as
// apps/backend/src/api/admin/seo/* answer them. Reads need content.view, the buttons
// content.publish, as the route table. "Send all pages" is refused within the hour (429) and
// while IndexNow is off (409). `/fake/seo-center {indexNowOff: true}` switches IndexNow off.

const SITE = "https://shop.example";
const now = () => new Date().toISOString();
const dhakaDay = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date());

let state;
/** Ids the admin's pass-through takes: `redir_` and 26 ULID characters. */
const redirId = (n) => `redir_01JG3Z8Q4W5E6R7T8Y9W0V${String(n).padStart(4, "0")}`;
const redirect = (n, from_path, to_path, type) => ({
  id: redirId(n),
  from_path,
  to_path,
  type,
  created_at: "2027-01-01T00:00:00.000Z",
});
const INDEX = [
  {
    id: "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B",
    title: "Acme Dome 4MP",
    handle: "acme-dome-4mp",
    indexable: true,
    reasons: [],
  },
  {
    id: "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2C",
    title: "Acme Bullet range",
    handle: "acme-bullet",
    indexable: false,
    reasons: ["no_photo"],
  },
  {
    id: "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2D",
    title: "Zenit Recorder 16",
    handle: "zenit-recorder-16",
    indexable: false,
    reasons: ["draft", "unchecked_copy"],
  },
];
const inIndexFilter = (p, f) =>
  f === "all" ||
  (f === "indexable" ? p.indexable : f === "noindex" ? !p.indexable : p.reasons.includes(f));
/** The writes in order ("POST /admin/seo/indexnow"), for the e2e. */
let writes = [];

export function resetSeoCenter() {
  writes = [];
  state = {
    indexNowOn: true,
    // Slice 2: the two settings, the redirects and a small catalogue for the indexing list.
    templates: null,
    robots: null,
    redirects: [
      redirect(1, "/asus-tuf-f15-2023", "/asus-tuf-gaming-f15", "301"),
      redirect(2, "/category/gaming-laptops", "/laptop/gaming", "301"),
      redirect(3, "/old-offer", null, "410"),
    ],
    made: 3,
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

/** Slice 2: templates, crawlers, redirects and the indexing list, with the route table's rights. */
function slice2(req, url, body, can) {
  const path = url.pathname;
  const settingKey = {
    "/admin/settings/seo_templates": "templates",
    "/admin/settings/robots": "robots",
  }[path];
  if (settingKey) {
    if (req.method === "GET") {
      if (!can("content.view") && !can("settings.view")) return forbidden;
      return [200, { key: path.split("/").at(-1), value: state[settingKey] }];
    }
    if (req.method !== "POST") return null;
    if (!can("content.publish") && !can("settings.edit")) return forbidden;
    writes.push(`POST ${path}`);
    state[settingKey] = body.value;
    return [200, { key: path.split("/").at(-1), value: body.value }];
  }
  if (path === "/admin/seo/overrides" && req.method === "GET") {
    return can("content.view") ? [200, { products: 312, categories: 18, brands: 4 }] : forbidden;
  }
  if (path === "/admin/seo/indexability" && req.method === "GET") {
    if (!can("content.view") || !can("catalogue.view")) return forbidden;
    const filter = url.searchParams.get("filter") ?? "noindex";
    const q = (url.searchParams.get("q") ?? "").toLowerCase();
    const found = INDEX.filter(
      (p) => !q || p.title.toLowerCase().includes(q) || p.handle.includes(q),
    );
    const rows = found.filter((p) => inIndexFilter(p, filter));
    const filters = [
      "all",
      "indexable",
      "noindex",
      "draft",
      "no_photo",
      "unapproved_copy",
      "unchecked_copy",
      "staff",
    ];
    return [
      200,
      {
        products: rows,
        count: rows.length,
        offset: 0,
        limit: 50,
        counts: Object.fromEntries(
          filters.map((f) => [f, found.filter((p) => inIndexFilter(p, f)).length]),
        ),
        site_url: SITE,
      },
    ];
  }
  if (path === "/admin/redirects") {
    if (req.method === "GET") {
      if (!can("content.view")) return forbidden;
      const q = url.searchParams.get("q") ?? "";
      const limit = Number(url.searchParams.get("limit") ?? 50);
      const offset = Number(url.searchParams.get("offset") ?? 0);
      const rows = state.redirects
        .filter((r) => !q || r.from_path.includes(q) || (r.to_path ?? "").includes(q))
        .sort((a, b) => a.from_path.localeCompare(b.from_path));
      return [
        200,
        { redirects: rows.slice(offset, offset + limit), count: rows.length, limit, offset },
      ];
    }
    if (req.method !== "POST") return null;
    if (!can("content.publish")) return forbidden;
    writes.push(`POST ${path}`);
    if (state.redirects.some((r) => r.from_path === body.from_path)) {
      return [400, { type: "invalid_data", message: "This old path already has a rule." }];
    }
    state.made += 1;
    const made = redirect(state.made, body.from_path, body.to_path ?? null, body.type ?? "301");
    state.redirects.push(made);
    return [201, { redirect: made }];
  }
  const del = path.match(/^\/admin\/redirects\/(redir_\w+)$/);
  if (del && req.method === "DELETE") {
    if (!can("content.publish")) return forbidden;
    writes.push(`DELETE ${path}`);
    state.redirects = state.redirects.filter((r) => r.id !== del[1]);
    return [200, { id: del[1], object: "redirect", deleted: true }];
  }
  return null;
}

export function seoCenterRoute(req, url, body, { me }) {
  const path = url.pathname;
  const other = slice2(req, url, body, (k) => (me.permissions ?? []).includes(k));
  if (other) return other;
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
