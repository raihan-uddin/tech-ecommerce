import { readdirSync, readFileSync } from "node:fs";

// Sample data for the mock Store API. Category tree mirrors the launch import
// (a client's import/categories.csv, top part); products and business details are made up.

/** The client the storefront is built for (CLIENT), else the first one in clients/. */
const CLIENT_ID =
  process.env.CLIENT ??
  readdirSync(new URL("../../clients/", import.meta.url), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()[0]!;
/** The client's first domain (`clients/<CLIENT>/client.json`), for media-host addresses. */
const CLIENT_DOMAIN = (
  JSON.parse(
    readFileSync(new URL(`../../clients/${CLIENT_ID}/client.json`, import.meta.url), "utf8"),
  ) as { domains: string[] }
).domains[0]!;

type Cat = {
  id: string;
  name: string;
  handle: string;
  parent_category_id: string | null;
  rank: number;
  metadata: Record<string, unknown> | null;
};

const tree: [string, string, string | null, Record<string, unknown> | null][] = [
  [
    "cctv-camera",
    "CCTV Camera",
    null,
    {
      icon: "eye",
      featured: true,
      name_bn: "সিসিটিভি ক্যামেরা",
      // Per-category header note chip (issue 976). Sample copy: no client names or unbacked claims.
      note: "Sample category note for the mock store",
      note_bn: "মক স্টোরের জন্য নমুনা ক্যাটাগরি নোট",
      // Stand-in for post-launch category_content. Only this category has it, so every other
      // category renders no SEO block and no FAQ. Sample text: no prices, dates or promises.
      bottom_heading: { en: "About this category", bn: "এই ক্যাটাগরি সম্পর্কে" },
      bottom_text: {
        en: "Sample category text for the mock store. This paragraph lists the kinds of products a shopper compares on this page, such as cameras, recorders and the accessories that go with them. It is long enough to be cut to two lines on a wide screen, so the read-more control appears. It names no prices, dates or promises. The shop writes this text in the catalogue, and a category with no text shows nothing in this block. The same paragraph is stored per language, and a missing language shows nothing rather than the other language.",
        bn: "নমুনা ক্যাটাগরি লেখা। এই অনুচ্ছেদে এই পাতার পণ্যের ধরন বলা হয়েছে, যেমন ক্যামেরা, রেকর্ডার এবং সাথে চলা জিনিসপত্র। লেখাটি চওড়া পর্দায় দুই লাইনে কাটা হয়, তাই আরও পড়ুন বোতাম দেখা যায়। এখানে কোনো দাম, তারিখ বা প্রতিশ্রুতি নেই। দোকান এই লেখা নিজে রাখে, আর লেখা না থাকলে এই অংশটি দেখায় না। একই লেখা ভাষা অনুসারে আলাদা, আর একটি ভাষা না থাকলে অন্য ভাষার লেখা দেখায় না।",
      },
      faqs: [
        {
          q: { en: "What does this category list?", bn: "এই ক্যাটাগরিতে কী থাকে?" },
          a: {
            en: "The products shown on this page. The shop writes each answer in the catalogue.",
            bn: "এই পাতায় যে পণ্যগুলো আছে। দোকান এই উত্তরটি লেখে।",
          },
        },
      ],
    },
  ],
  ["ip-camera", "IP Camera", "cctv-camera", { icon: "camera", featured: true }],
  ["hd-analog-camera", "HD Analog Camera", "cctv-camera", { icon: "faceplate", featured: true }],
  ["wifi-camera", "Wi-Fi Camera", "cctv-camera", { icon: "smartphone", featured: true }],
  [
    "recorder",
    "Recorder (NVR / DVR)",
    null,
    {
      icon: "film",
      featured: true,
      name_bn: "রেকর্ডার (NVR / DVR)",
      // EN-only note to verify Bangla never falls back to English (issue 976).
      note: "Sample English-only category note",
      // The shop's own price-list quick answer (issue 167), English only: /bn shows the
      // generated one.
      price_list_answer: "Sample quick answer written by the shop for the mock store.",
    },
  ],
  ["nvr", "NVR", "recorder", { icon: "rack", featured: true }],
  ["dvr-xvr", "DVR / XVR", "recorder", null],
  ["network", "Network", null, { icon: "network-switch", name_bn: "নেটওয়ার্ক" }],
  ["poe-switch", "PoE Switch", "network", { icon: "bolt", featured: true }],
  ["storage", "Storage", null, { icon: "hdd", name_bn: "স্টোরেজ" }],
  ["hard-disk-storage", "Hard Disk & Memory", "storage", null],
  ["power", "Power", null, { icon: "ups", name_bn: "পাওয়ার" }],
  ["ups-power", "UPS & Power Supply", "power", null],
  ["access-intercom", "Access & Intercom", null, { icon: "door", name_bn: "অ্যাক্সেস ও ইন্টারকম" }],
  ["access-control", "Access Control & Attendance", "access-intercom", null],
  // The rest of the launch top level, each with a child (so each has a menu arrow): the desktop
  // category bar is then as full as a real store's.
  ["display-media", "Display & Media", null, { icon: "monitor", name_bn: "ডিসপ্লে ও মিডিয়া" }],
  ["monitor", "Monitor", "display-media", null],
  ["office", "Office & Computer", null, { icon: "laptop", name_bn: "অফিস ও কম্পিউটার" }],
  ["computer-accessories", "Computer Accessories", "office", null],
  ["accessories", "Accessories", null, { icon: "wrench", name_bn: "অ্যাক্সেসরিজ" }],
  ["cable-connectors", "Cable & Connectors", "accessories", null],
];

export const categories: Cat[] = tree.map(([handle, name, parent, metadata], i) => ({
  id: `pcat_${handle}`,
  name,
  handle,
  parent_category_id: parent ? `pcat_${parent}` : null,
  rank: i,
  // The client's intro on the listing (long enough to be cut to one line on desktop).
  description:
    handle === "cctv-camera"
      ? "Sample intro for the mock store: HD analog, IP and Wi-Fi cameras for homes, shops, offices and factories, with recorders, hard disks, PoE switches and cable to match. Compare models by resolution, lens and night vision, then order online or visit the showroom."
      : null,
  metadata,
}));

/**
 * The filter landing pages as staff keep them in admin (apps/backend GET /store/filter-pages):
 * three camera brands, one recorder brand, one published attribute page and one unpublished
 * attribute page. Demand fields stay in admin and are not on this list.
 */
const landing = (category: string, path: string, brand: string, en: string, bn: string) => ({
  category_id: `pcat_${category}`,
  category,
  brand: brand.toLowerCase(),
  path: `${path}/${brand.toLowerCase()}`,
  has_products: true,
  intro: { en: `${brand} ${en}`, bn: `${brand} ${bn}` },
});
const cameraIntro = [
  "CCTV cameras for homes, shops and offices. Sample intro for the mock store.",
  "সিসিটিভি ক্যামেরা, বাসা, দোকান ও অফিসের জন্য। মক স্টোরের নমুনা ভূমিকা।",
] as const;
export const filterPages = [
  ...["Dahua", "Hikvision", "Uniview"].map((brand) =>
    landing("cctv-camera", "/cctv-camera", brand, ...cameraIntro),
  ),
  landing(
    "nvr",
    "/recorder/nvr",
    "Hikvision",
    "network video recorders (NVR). Sample intro for the mock store.",
    "নেটওয়ার্ক ভিডিও রেকর্ডার (NVR)। মক স্টোরের নমুনা ভূমিকা।",
  ),
  // Resolution 3MP (issue 859). The mock's IP cameras with i % 3 === 1 store value_number "3".
  {
    category_id: "pcat_cctv-camera",
    category: "cctv-camera",
    brand: null,
    attribute: {
      key: "resolution_mp",
      value: "3",
      unit: "MP",
      name: { en: "Resolution", bn: "রেজোলিউশন" },
      value_label: { en: "3MP", bn: "3MP" },
    },
    path: "/cctv-camera/3mp",
    slug: "3mp",
    published: true,
    has_products: true,
    intro: {
      en: "3MP CCTV cameras for homes and shops. Sample intro for the mock store.",
      bn: "3MP সিসিটিভি ক্যামেরা, বাসা ও দোকানের জন্য। মক স্টোরের নমুনা ভূমিকা।",
    },
    seo_title: { en: "3MP CCTV Camera Price in Bangladesh", bn: "" },
    h1: { en: "3MP CCTV cameras", bn: "" },
    seo_description: {
      en: "3MP CCTV cameras with prices in Bangladesh. Sample meta for the mock store.",
      bn: "",
    },
  },
  // Unpublished: the clean URL still opens, noindex, and stays out of the sitemap.
  {
    category_id: "pcat_cctv-camera",
    category: "cctv-camera",
    brand: null,
    attribute: {
      key: "audio",
      value: "true",
      unit: null,
      name: { en: "Audio", bn: "অডিও" },
      value_label: { en: "Yes", bn: "Yes" },
    },
    path: "/cctv-camera/audio-true",
    slug: "audio-true",
    published: false,
    has_products: true,
    intro: {
      en: "Cameras with audio. Sample intro for the mock store.",
      bn: "অডিওসহ ক্যামেরা। মক স্টোরের নমুনা ভূমিকা।",
    },
    seo_title: null,
    h1: null,
    seo_description: null,
  },
];

/**
 * The brand hub's staff-set extras (issue 165), merged into GET /store/brands: Hikvision has both
 * badges ticked and two series chips; Uniview has no sales but a pick of its own (the first one is
 * out of stock); Dahua has neither, so its page shows no badge, chip or best-seller section.
 */
export const brandContent: Record<string, Record<string, unknown>> = {
  hikvision: {
    official_partner: true,
    genuine: true,
    series: [
      { label: { en: "AcuSense", bn: "অ্যাকুসেন্স" }, href: "/search?q=acusense" },
      { label: { en: "Recorders", bn: "" }, href: "/recorder/nvr?brand=hikvision" },
    ],
  },
  uniview: { best_sellers: ["uniview-ipc2116-3mp", "uniview-ipc2106-2mp", "uniview-ipc2111-4mp"] },
};

/**
 * GET /store/brands/:handle/best-sellers (issue 165): handles ranked by units delivered in the
 * last 30 days. Hikvision: six, the first out of stock (left out), so five show. Dahua: one, too
 * few for a ranking.
 */
export const brandBestSellers: Record<string, string[]> = {
  hikvision: [
    "hikvision-ipc2112-2mp",
    "hikvision-ipc2102-4mp",
    "hikvision-ipc2117-4mp",
    "hikvision-ipc2122-3mp",
    "hikvision-ipc2107-3mp",
    "hikvision-ipc2127-2mp",
  ],
  dahua: ["dahua-ipc2105-4mp"],
};

export const region = {
  id: "reg_bd",
  name: "Bangladesh",
  currency_code: "bdt",
  countries: [{ iso_2: "bd" }],
};

/**
 * E2E_BULK=1 adds Wi-Fi cameras (i >= 39): with the 30 IP cameras, CCTV Camera has more than three
 * pages of 20, for the hybrid Load more spec (load-more-hybrid.spec.ts). Off by default: other
 * specs count products. A larger number adds that many instead (load tests, perf/crawl).
 */
const BULK = process.env.E2E_BULK ? Math.max(45, Number(process.env.E2E_BULK) || 0) : 0;

const brands = ["Dahua", "Uniview", "Hikvision", "EZVIZ", "Imou"];

/**
 * 30 IP cameras + 6 NVRs: mixed stock, call-for-price and no-photo products. Product page fields:
 * brand, SKU, card price (every 3rd), typed specs (every 3rd). Then one cable sold by the metre
 * (i = 36), in stock and the oldest product; it has no `sale_unit`, like a response cached
 * before the backend sent one, so the imported `unit: m` decides. Last (i = 37, issue 840) the
 * same kind of cable sold two ways: a variant by the metre (from 5 m in steps of 5 m) and a
 * 305 m coil sold as one piece.
 */
/** A day in Bangladesh as the backend sends it (`YYYY-MM-DD`), `days` from today. */
const dhakaDay = (days: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(Date.now() + days * 864e5);

export const products = Array.from({ length: 39 + BULK }, (_, i) => {
  const bulk = i >= 39;
  // i = 38 (issue 179): an IP camera stopped by the maker and permanently redirected to its
  // successor. The shop leaves it out of every list, so the 30 IP cameras the specs count stay 30.
  const redirected = i === 38;
  const coil = i === 37;
  const cable = i === 36 || coil;
  const nvr = i >= 30 && !cable && !bulk && !redirected;
  const cat = cable ? "cable-connectors" : nvr ? "nvr" : bulk ? "wifi-camera" : "ip-camera";
  const brand = brands[i % brands.length]!;
  const model = coil
    ? "CAT6-305"
    : cable
      ? "CAT6"
      : nvr
        ? `NVR${4100 + i}-${i % 2 ? 8 : 16}P`
        : `IPC${2100 + i}-${(i % 3) + 2}MP`;
  const callForPrice = i % 11 === 7;
  const stock = cable ? 12 : i % 4 === 0 ? 0 : i % 4 === 1 ? 2 : 12;
  const needsPhoto = i % 5 === 3;
  // Content cards (issue 904): i = 14 has every field the shop can write; i = 17 has no content
  // at all (no warranty, features, specs or notes), so its page shows none of the product cards.
  const fullContent = i === 14;
  const noContent = i === 17;
  // Taka: per piece, or per metre for the cables.
  const price = coil ? 60 : cable ? 45 : 1500 + i * 850;
  return {
    id: `prod_${i}`,
    handle: `${brand}-${model}`.toLowerCase(),
    title: `${brand} ${model} ${cable ? "Cable" : nvr ? "Network Video Recorder" : "IP Camera"}`,
    thumbnail: needsPhoto ? null : "/brand/favicon.svg",
    // The cables are the oldest products; i = 36 is the oldest of all.
    created_at: new Date(Date.UTC(2026, 10, cable ? 0 : 1 + i, coil ? 12 : 0)).toISOString(),
    description: `${brand} ${model}: sample description for the mock Store API.`,
    images: needsPhoto
      ? []
      : [
          { url: "/brand/favicon.svg" },
          { url: "/brand/logo-a.svg" },
          // i = 5 has four photos: the quick view's thumbnail row at F-11's size.
          ...(i === 5 ? [{ url: "/brand/logo-b.svg" }, { url: "/brand/logo-c.svg" }] : []),
        ],
    brand: { name: brand, handle: brand.toLowerCase() },
    attribute_values: [
      // The first "X vs Y" pair (issue 194) has a number attribute whose admin rule says higher
      // is better, so its spec row has a winner.
      ...(i === 1 || i === 2
        ? [
            {
              value_number: i === 1 ? "30" : "20",
              attribute: {
                key: "night_vision_m",
                label: { en: "Night vision", bn: "নাইট ভিশন" },
                unit: "m",
                type: "number",
                better: "higher",
              },
            },
          ]
        : []),
      // i = 4 (issue 1500): its specs are in spec table groups, Lens (rank 5) before Image
      // (rank 10); Audio has no group, so it comes after them under "Other".
      ...(i % 3 === 1 && !coil
        ? [
            {
              value_number: String((i % 3) + 2),
              attribute: {
                key: "resolution_mp",
                label: { en: "Resolution", bn: "রেজোলিউশন" },
                unit: "MP",
                ...(i === 4
                  ? { spec_group: { key: "image", label: { en: "Image", bn: "ছবি" }, rank: 10 } }
                  : {}),
              },
            },
            { value_bool: true, attribute: { key: "audio", label: { en: "Audio" } } },
            {
              value_text: i % 6 === 1 ? "2.8 mm" : "3.6 mm",
              attribute: {
                key: "lens",
                label: { en: "Lens", bn: "লেন্স" },
                ...(i === 4
                  ? { spec_group: { key: "lens", label: { en: "Lens", bn: "লেন্স" }, rank: 5 } }
                  : {}),
              },
            },
          ]
        : []),
    ],
    metadata: {
      model_number: model,
      // Issue 1714 (uniview-ipc2126-4mp): a Bangla name, for search on /bn.
      ...(i === 26 ? { title_bn: "ইউনিভিউ IPC2126-4MP আইপি ক্যামেরা" } : {}),
      ...(noContent
        ? {}
        : {
            warranty: 12,
            features: cable
              ? ["Solid copper conductors", "Cut to length"]
              : [`${(i % 3) + 2}MP image sensor`, "PoE powered"],
          }),
      // Issue 733: an MP4 on the shop's media host (media.<domain>: the production CSP's case) and
      // a 360° view of eight photos on the shop itself, in order.
      ...(i === 19
        ? {
            video_url: `https://media.${CLIENT_DOMAIN}/v/sample-video.mp4`,
            view_360: Array.from({ length: 8 }, (_, n) => `/brand/360/frame-${n + 1}.webp`),
          }
        : {}),
      ...(fullContent
        ? {
            pros: ["Sample pro one", "Sample pro two"],
            cons: ["Sample con one"],
            best_for: ["Sample use one", "Sample use two"],
            in_box: ["Sample item one", "Sample item two"],
            summary_bn: "নমুনা বাংলা সারাংশ: মক স্টোরের জন্য লেখা।",
            // Issue 1501: the shop note (both languages) and the reviewed-by line.
            take_note: "Sample shop note in English.",
            take_note_bn: "নমুনা দোকানের নোট।",
            reviewed_by: "Sample review team",
            reviewed_at: "2026-12-20",
            // The second handle does not exist: only the first becomes a link.
            compare_with: ["dahua-ipc2115-2mp", "no-such-product"],
            spec_pdf: "https://files.example.com/sample-spec-sheet.pdf",
            // Issue 907: an NVR (in stock), the per-metre cable and an NVR that is out of stock
            // (left out of the card), and the product video.
            bought_with: ["uniview-nvr4131-8p", "uniview-cat6", "hikvision-nvr4132-16p"],
            video_url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            // Issue 808: PDF downloads from the media library, in the staff's order.
            documents: [
              {
                media_id: "med_mock_datasheet",
                url: "https://files.example.com/media-sample-datasheet.pdf",
                title: { en: "Sample datasheet", bn: "নমুনা ডেটাশিট" },
                size_bytes: 1572864,
              },
              {
                media_id: "med_mock_manual",
                url: "https://files.example.com/media-sample-manual.pdf",
                title: { en: "Sample user manual" },
                size_bytes: 204800,
              },
            ],
          }
        : {}),
      ...(cable && !coil ? { unit: "m", sell_by_length: true } : {}),
      ...(needsPhoto ? { needs_photo: true, seo_noindex: true } : {}),
      // Issue 303 (i = 26, uniview-ipc2126-4mp): the Bangla name and description and the warranty
      // terms. As if written past the admin's checks: they carry HTML, which the page must print
      // as text (a script, and an image whose error handler would run).
      ...(i === 26
        ? {
            title_bn: "ইউনিভিউ IPC2126-4MP আইপি ক্যামেরা",
            description_bn:
              'নমুনা বাংলা বিবরণ।\n<script>window.__xss = "description"</script><img src=x onerror="window.__xss = \'image\'">',
            warranty_text:
              "Sample warranty terms in English. <img src=x onerror=\"window.__xss = 'warranty'\">",
            warranty_text_bn: "নমুনা ওয়ারেন্টির শর্ত।",
            take_note: 'Sample note. <script>window.__xss = "note"</script>',
          }
        : {}),
      ...(i === 6 || i === 30 ? { featured: true } : {}),
      // Out of stock (24 % 4 = 0) and stopped by the maker: its card offers no Notify me, and its
      // PDP shows the discontinued banner + successor link (issue 179).
      ...(i === 24 ? { manufacturer_discontinued: true, successor_id: "prod_2" } : {}),
      // Issue 304 (product SEO widget): its canonical points at i = 1, it is kept out of the
      // Merchant Center and Meta feeds, and it has a GTIN and the maker's part number.
      ...(i === 11
        ? {
            canonical_url: "/uniview-ipc2101-3mp",
            merchant_feed: false,
            gtin: "4006381333931",
            mpn: "IPC2111-4MP-OEM",
          }
        : {}),
      // Issue 1324: its canonical points at i = 13, which has no photo (13 % 5 = 3) and so is
      // noindex: the page ignores the override and keeps its own canonical.
      ...(i === 12 ? { canonical_url: "/ezviz-ipc2113-3mp" } : {}),
      // Out of stock (20 % 4 = 0) and stopped by the maker, with no newer model set: its card says
      // "Discontinued" and has no button (S-01 235:9416, issue 179).
      ...(i === 20 ? { manufacturer_discontinued: true } : {}),
      // In stock (18 % 4 = 2), call for price (18 % 11 = 7) and stopped by the maker: the stock
      // left still sells, so its card keeps "Call now" (review of #1318).
      ...(i === 18 ? { manufacturer_discontinued: true, successor_id: "prod_2" } : {}),
      // Stopped by the maker and permanently redirected to prod_2 (issue 179).
      ...(redirected
        ? {
            manufacturer_discontinued: true,
            successor_id: "prod_2",
            redirect_to_successor: true,
          }
        : {}),
      key_specs: noContent
        ? {}
        : cable
          ? { Category: "Cat6", Conductor: "Copper" }
          : nvr
            ? { Channels: i % 2 ? "8" : "16", PoE: "Yes" }
            : { Resolution: `${(i % 3) + 2}MP`, Lens: "2.8 mm" },
    },
    // The two-way cable is in no category, so the cable category keeps its single product.
    categories: coil ? [] : [{ id: `pcat_${cat}` }],
    // Computed by the backend (#182): shoppers get no exact counts, only a count when low.
    // i = 10 has no stock_state (the backend's lookup failed): unknown, not out of stock.
    ...(i === 10 ? {} : { stock_state: stock === 0 ? "out" : stock <= 3 ? "low" : "in" }),
    ...(stock > 0 && stock <= 3 ? { low_stock_qty: stock } : {}),
    // Issue 319: i = 16 (out of stock) is expected back on a fixed day far ahead, so its card
    // reads the same on any day (screenshots). i = 20 has the same date but is discontinued:
    // its page says it will not be restocked, and no date. i = 4 (out of stock) has a date that
    // passed yesterday, as a search document has until the nightly reindex (the real Store API
    // drops it at once): the storefront must show nothing for it.
    ...(i === 16 || i === 20
      ? { expected_date: "2099-06-15" }
      : i === 4
        ? { expected_date: dhakaDay(-1) }
        : {}),
    ...(coil
      ? {
          options: [
            {
              id: "opt_sold_as",
              title: "Sold as",
              values: [{ value: "Per metre" }, { value: "305 m coil" }],
            },
          ],
        }
      : {}),
    // The options of the NVR with several variants (i = 34, issue 849).
    ...(i === 34
      ? {
          options: [
            { id: "opt_disk", title: "Hard disk", values: [{ value: "None" }, { value: "2 TB" }] },
            { id: "opt_colour", title: "Colour", values: [{ value: "Black" }, { value: "White" }] },
          ],
        }
      : {}),
    variants: [
      {
        id: `variant_${i}`,
        sku: `SKU-${1000 + i}`,
        // As the backend adds it to every variant (issue 840).
        ...(coil
          ? {
              stock_state: "in",
              options: [{ option_id: "opt_sold_as", value: "Per metre" }],
              sale_unit: { sold_by: "metre", min: 5, step: 5 },
            }
          : {}),
        ...(i === 34
          ? {
              stock_state: "in",
              options: [
                { option_id: "opt_disk", value: "None" },
                { option_id: "opt_colour", value: "Black" },
              ],
            }
          : {}),
        price_info: {
          call_for_price: callForPrice,
          card_amount: i % 3 === 0 && !cable ? price + 140 : null,
        },
        // Call-for-price variants keep a price in Medusa: the flag must hide it.
        calculated_price: {
          calculated_amount: price,
          original_amount: i % 6 === 2 ? price + 400 : price,
        },
      },
      // One NVR (i = 34, in stock) has more variants: its card offers Choose Options. With a
      // 2 TB disk: dearer, a former price, 2 left and a photo of its own. White: out of stock.
      // There is no white one with a disk, so that combination cannot be chosen.
      ...(i === 34
        ? [
            {
              id: "variant_34b",
              sku: "SKU-1034-B",
              stock_state: "low",
              low_stock_qty: 2,
              options: [
                { option_id: "opt_disk", value: "2 TB" },
                { option_id: "opt_colour", value: "Black" },
              ],
              images: [{ url: "/brand/logo-a.svg" }],
              price_info: { call_for_price: false, card_amount: null },
              calculated_price: { calculated_amount: price + 6500, original_amount: price + 8000 },
            },
            {
              id: "variant_34c",
              sku: "SKU-1034-C",
              stock_state: "out",
              options: [
                { option_id: "opt_disk", value: "None" },
                { option_id: "opt_colour", value: "White" },
              ],
              price_info: { call_for_price: false, card_amount: null },
              calculated_price: { calculated_amount: price + 500, original_amount: price + 500 },
            },
          ]
        : []),
      ...(coil
        ? [
            {
              id: "variant_37b",
              sku: "SKU-1037-B",
              stock_state: "in",
              options: [{ option_id: "opt_sold_as", value: "305 m coil" }],
              sale_unit: { sold_by: "piece", min: 1, step: 1 },
              price_info: { call_for_price: false, card_amount: null },
              calculated_price: { calculated_amount: 16500, original_amount: 16500 },
            },
          ]
        : []),
    ],
  };
});

export type SaleUnit = { sold_by: string; min: number; step: number };

/**
 * How the variant is sold, as the backend works it out (issue 840): the variant's own setting,
 * else per metre from 1 m for a product the import marked `unit: m`, else one piece.
 */
export function saleUnitOf(p: { metadata: object }, v: object): SaleUnit {
  if ("sale_unit" in v) return v.sale_unit as SaleUnit;
  const metre = (p.metadata as { unit?: string }).unit === "m";
  return { sold_by: metre ? "metre" : "piece", min: 1, step: 1 };
}

/**
 * `GET /store/settings/storefront` (lead contract, 3 Dec): delivery fees in taka, and the GA4 id
 * from admin Integrations (#549; a test id, so the cookie banner shows).
 */
export const storefront = {
  // free_over (issue 964): the mock shop gives free delivery on orders from ৳5,000.
  delivery: { inside_dhaka: 60, outside_dhaka: 120, pickup: 0, free_over: 5000 },
  analytics: { ga4_measurement_id: "G-TEST000001" },
  demand: { notify_me: true, product_requests: true },
  // 0 %: the shop charges no VAT, so no page mentions VAT (issue 627).
  tax: { vat_rate_pct: 0, prices_include_tax: true },
};

/**
 * The backend's gateways and what each adds to `payment_marks` / `payment_gateway` of
 * `GET /store/settings/storefront` (issue 945; apps/backend `GATEWAYS`). Never a stored list:
 * the mock works the marks out from its gateway switches, like the backend (`paymentMarks`).
 */
export const GATEWAY_MARKS = {
  sslcommerz: { marks: ["visa", "mastercard", "amex"], card_gateway: "SSLCOMMERZ" },
  bkash: { marks: ["bkash"], card_gateway: null },
} as const;
export type GatewaySwitches = Partial<Record<keyof typeof GATEWAY_MARKS, boolean>>;
/** The mock shop has both gateways switched on, so the footer shows marks in every journey. */
export const GATEWAYS_ON: GatewaySwitches = { sslcommerz: true, bkash: true };
const MARK_ORDER = ["bkash", "nagad", "rocket", "visa", "mastercard", "amex"];

export function paymentMarks(on: GatewaySwitches) {
  const offered = Object.entries(GATEWAY_MARKS).flatMap(([slug, g]) =>
    on[slug as keyof typeof GATEWAY_MARKS] ? [g] : [],
  );
  const marks = offered.flatMap((g): readonly string[] => g.marks);
  return {
    payment_marks: MARK_ORDER.filter((m) => marks.includes(m)),
    payment_gateway: offered.find((g) => g.card_gateway)?.card_gateway ?? null,
  };
}

export const settings = {
  trading_name: { en: "Sample Store", bn: "স্যাম্পল স্টোর" },
  legal_name: "Sample Store Ltd.",
  short_name: "Sample",
  tagline: { en: "CCTV & security solutions", bn: "সিসিটিভি ও নিরাপত্তা সমাধান" },
  // Written in English only (issue 945): the /bn footer keeps the Bangla tagline.
  about: { en: "Sample Store sells CCTV cameras and delivers them across Dhaka.", bn: "" },
  hotline: "01700-000000",
  whatsapp: "01700-000000",
  phones: [{ label: "sales", number: "01700-000001" }],
  emails: { support: "support@example.com" },
  domain: "example.com",
  address: {
    en: {
      shop: "Shop 1",
      floor: "1st floor",
      building: "Sample Tower",
      city: "Dhaka",
      postcode: "1207",
    },
    bn: { shop: "দোকান ১", floor: "১ম তলা", building: "স্যাম্পল টাওয়ার", city: "ঢাকা" },
    country: "BD",
    maps_url: "https://maps.example.com/sample",
  },
  // One entry per day, as the admin form saves them (the footer joins equal neighbours).
  opening_hours: [
    ...(["sat", "sun", "mon", "tue", "wed", "thu"] as const).map((day) => ({
      day,
      open: "10:00",
      close: "20:00",
      closed: false,
    })),
    { day: "fri", open: null, close: null, closed: true },
  ],
  support: {
    return_policy_summary: { en: "7-day replacement policy", bn: "7 দিনের রিপ্লেসমেন্ট পলিসি" },
    return_period_days: 7,
    survey_area: { en: "Dhaka city & nearby", bn: "ঢাকা শহর ও আশপাশে" },
  },
  social: {
    facebook: "https://facebook.example.com/sample",
    youtube: "https://youtube.example.com/sample",
    instagram: "https://instagram.example.com/sample",
  },
  legal: { trade_licence: "TRAD/0000", tin: "000000000000", bin: "", dbid: "DBID-0000" },
};

// "X vs Y" comparison pages (issue 194), as GET /store/comparisons answers: published, both
// products published. The first pair has photos and written content (indexable); the second has
// no written content and a product without a photo (i % 5 === 3), so its page is noindex and out
// of the sitemap.
const written = {
  a: {
    pros: { en: ["Sees 30 m in the dark", "Metal housing"], bn: ["অন্ধকারে ৩০ মিটার দেখে"] },
    cons: { en: ["Costs more"], bn: [] },
    best_for: { en: "Shops and warehouses", bn: "দোকান ও গুদাম" },
    badge: "best_performance",
  },
  b: {
    pros: { en: ["Lower price"], bn: [] },
    cons: { en: ["Shorter night vision"], bn: [] },
    best_for: { en: "Homes on a budget", bn: "" },
    badge: "best_value",
  },
  our_verdict: {
    en: "Buy the first if you watch a large dark area; the second is enough for a home.",
    bn: "বড় অন্ধকার জায়গার জন্য প্রথমটি; বাসার জন্য দ্বিতীয়টিই যথেষ্ট।",
  },
  author_role: { en: "Senior CCTV technician", bn: "সিনিয়র সিসিটিভি টেকনিশিয়ান" },
  author_bio: { en: "Installs cameras for shops every week.", bn: "" },
};
const vs = (
  a: (typeof products)[number],
  b: (typeof products)[number],
  en: string,
  content: typeof written | null = null,
) => ({
  path: `/compare/${a.handle}-vs-${b.handle}`,
  product_a: a.handle,
  product_b: b.handle,
  title_a: a.title,
  title_b: b.title,
  verdict: { en, bn: "দুটিই ভালো; বাজেট অনুযায়ী বেছে নিন।" },
  author_name: "Karim Ahmed",
  author_url: "https://example.test/karim",
  content,
  updated_at: "2026-12-01T00:00:00.000Z",
});
export const comparisons = [
  vs(
    products[1]!,
    products[2]!,
    "Pick the first for a sharper picture; the second costs less.",
    written,
  ),
  {
    ...vs(
      products[2]!,
      products[3]!,
      "The second has no photo yet, so this page stays out of search.",
    ),
    author_name: "editor@example.test", // saved before issue 1736: the page names the shop instead
  },
];
