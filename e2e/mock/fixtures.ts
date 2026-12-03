// Sample data for the mock Store API. Category tree mirrors the launch import
// (a client's import/categories.csv, top part); products and business details are made up.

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
    { icon: "camera", featured: true, name_bn: "সিসিটিভি ক্যামেরা" },
  ],
  ["ip-camera", "IP Camera", "cctv-camera", { icon: "camera", featured: true }],
  ["hd-analog-camera", "HD Analog Camera", "cctv-camera", { icon: "camera", featured: true }],
  ["wifi-camera", "Wi-Fi Camera", "cctv-camera", { icon: "router", featured: true }],
  ["recorder", "Recorder (NVR / DVR)", null, { icon: "hdd", featured: true }],
  ["nvr", "NVR", "recorder", { icon: "hdd", featured: true }],
  ["dvr-xvr", "DVR / XVR", "recorder", null],
  ["network", "Network", null, { icon: "network-switch" }],
  ["poe-switch", "PoE Switch", "network", { icon: "network-switch", featured: true }],
  ["storage", "Storage", null, { icon: "hdd" }],
  ["hard-disk-storage", "Hard Disk & Memory", "storage", null],
  ["power", "Power", null, { icon: "ups" }],
  ["access-intercom", "Access & Intercom", null, { icon: "door" }],
];

export const categories: Cat[] = tree.map(([handle, name, parent, metadata], i) => ({
  id: `pcat_${handle}`,
  name,
  handle,
  parent_category_id: parent ? `pcat_${parent}` : null,
  rank: i,
  metadata,
}));

export const region = {
  id: "reg_bd",
  name: "Bangladesh",
  currency_code: "bdt",
  countries: [{ iso_2: "bd" }],
};

const brands = ["Dahua", "Uniview", "Hikvision", "EZVIZ", "Imou"];

/** 30 IP cameras + 6 NVRs: mixed stock, call-for-price and no-photo products. */
export const products = Array.from({ length: 36 }, (_, i) => {
  const nvr = i >= 30;
  const cat = nvr ? "nvr" : "ip-camera";
  const brand = brands[i % brands.length]!;
  const model = nvr ? `NVR${4100 + i}-${i % 2 ? 8 : 16}P` : `IPC${2100 + i}-${(i % 3) + 2}MP`;
  const callForPrice = i % 11 === 7;
  const stock = i % 4 === 0 ? 0 : i % 4 === 1 ? 2 : 12;
  const needsPhoto = i % 5 === 3;
  return {
    id: `prod_${i}`,
    handle: `${brand}-${model}`.toLowerCase(),
    title: `${brand} ${model} ${nvr ? "Network Video Recorder" : "IP Camera"}`,
    thumbnail: needsPhoto ? null : "/brand/favicon.svg",
    created_at: new Date(Date.UTC(2026, 10, 1 + i)).toISOString(),
    metadata: {
      ...(needsPhoto ? { needs_photo: true, seo_noindex: true } : {}),
      ...(i === 6 || i === 30 ? { featured: true } : {}),
      key_specs: nvr
        ? { Channels: i % 2 ? "8" : "16", PoE: "Yes" }
        : { Resolution: `${(i % 3) + 2}MP`, Lens: "2.8 mm" },
    },
    categories: [{ id: `pcat_${cat}` }],
    variants: [
      {
        id: `variant_${i}`,
        inventory_quantity: stock,
        manage_inventory: true,
        price_info: { call_for_price: callForPrice },
        // Call-for-price variants keep a price in Medusa: the flag must hide it.
        calculated_price: {
          calculated_amount: 1500 + i * 850,
          original_amount: i % 6 === 2 ? 1500 + i * 850 + 400 : 1500 + i * 850,
        },
      },
    ],
  };
});

export const settings = {
  trading_name: { en: "Sample Store", bn: "স্যাম্পল স্টোর" },
  legal_name: "Sample Store Ltd.",
  short_name: "Sample",
  tagline: { en: "CCTV & security solutions", bn: "সিসিটিভি ও নিরাপত্তা সমাধান" },
  hotline: "01700-000000",
  phones: [{ label: "sales", number: "01700-000001" }],
  emails: { support: "support@example.com" },
  domain: "example.com",
  address: {
    en: { shop: "Shop 1", floor: "1st floor", building: "Sample Tower", city: "Dhaka" },
    bn: { shop: "দোকান ১", floor: "১ম তলা", building: "স্যাম্পল টাওয়ার", city: "ঢাকা" },
    country: "BD",
    maps_url: "https://maps.example.com/sample",
  },
  opening_hours: [
    { day: "sat", open: "10:00", close: "20:00" },
    { day: "fri", closed: true },
  ],
  social: { facebook: "https://facebook.example.com/sample" },
  legal: { trade_licence: "TRAD/0000", tin: "000000000000", bin: "", dbid: "DBID-0000" },
};
