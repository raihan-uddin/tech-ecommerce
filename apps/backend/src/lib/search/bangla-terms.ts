/**
 * How shoppers write the catalogue's English words and brand names in Bangla letters (issue 2104).
 * The catalogue keeps them in English, also inside Bangla names ("IP ক্যামেরা", "PoE সুইচ",
 * "Wi-Fi", every brand), so each Bangla spelling becomes a one-way synonym of the English word:
 * a Bangla query then reads the English text; an English query is never changed.
 *
 * Rules of the list (Meilisearch 1.59, checked against the server; search.unit.spec holds them):
 * - Typo tolerance does not reach a synonym, so every common spelling is its own entry.
 * - A hyphen is a space ("ওয়াই-ফাই" is "ওয়াই ফাই"), and both ways to type য়, ড় and ঢ় are one
 *   letter: neither needs a second entry.
 * - A spelling has at most three words; longer ones get no synonym at all.
 * - No zero-width joiner: the query loses them before it is asked (`banglaQuery`).
 * - A word with another everyday meaning is left out ("তার"; "গিগাবাইট" is the unit before it
 *   is a brand).
 *
 * Shared by every client. A shop's own words go in `clients/<id>/search/synonyms.json`.
 * Each key is the catalogue's English word or words (comma separated); the value is how
 * shoppers write it in Bangla.
 */

/** Product words. */
export const BANGLA_PRODUCT_WORDS: Readonly<Record<string, readonly string[]>> = {
  "wifi, wi-fi": ["ওয়াইফাই", "ওয়াই ফাই", "ওাইফাই"],
  wireless: ["ওয়্যারলেস", "ওয়ারলেস"],
  ip: ["আইপি", "আই পি"],
  poe: ["পিওই", "পি ও ই"],
  switch: ["সুইচ"],
  router: ["রাউটার", "রাওটার"],
  network: ["নেটওয়ার্ক"],
  onu: ["ওএনইউ"],
  extender: ["এক্সটেন্ডার"],
  ups: ["ইউপিএস", "ইউ পি এস"],
  ips: ["আইপিএস", "আই পি এস"],
  battery: ["ব্যাটারি", "ব্যাটারী", "বেটারি"],
  "power supply": ["পাওয়ার সাপ্লাই"],
  "adapter, adaptor": ["অ্যাডাপ্টার", "এডাপ্টার", "অ্যাডাপটার", "এ্যাডাপ্টার", "এডাপটার"],
  "doorbell, door bell": ["ডোরবেল", "ডোর বেল", "কলিং বেল", "কলিংবেল"],
  intercom: ["ইন্টারকম"],
  "access control": ["অ্যাক্সেস কন্ট্রোল", "এক্সেস কন্ট্রোল", "একসেস কন্ট্রোল", "এ্যাক্সেস কন্ট্রোল"],
  attendance: ["অ্যাটেনডেন্স", "এটেনডেন্স", "এটেন্ডেন্স", "অ্যাটেন্ডেন্স", "হাজিরা"],
  fingerprint: ["ফিঙ্গারপ্রিন্ট", "ফিঙ্গার প্রিন্ট"],
  lock: ["লক"],
  // Not "সিসি" alone: with it, "সিসি ক্যামেরা" also reads as the two words "cctv camera" and a
  // stand for CCTV cameras came before the cameras. The typed word still finds "সিসিটিভি" by
  // its beginning.
  cctv: ["সিসি টিভি", "সি সি টিভি", "সি সি ক্যামেরা", "সিসি ক্যাম"],
  camera: ["ক্যামরা", "কেমেরা", "কামেরা", "ক্যামারা"],
  dome: ["ডোম"],
  bullet: ["বুলেট"],
  ptz: ["পিটিজেড", "পি টি জেড"],
  solar: ["সোলার"],
  outdoor: ["আউটডোর"],
  indoor: ["ইনডোর"],
  "night vision": ["নাইট ভিশন"],
  smart: ["স্মার্ট"],
  mini: ["মিনি"],
  audio: ["অডিও"],
  xvr: ["এক্সভিআর"],
  recorder: ["রেকর্ডার"],
  "channel, ch": ["চ্যানেল"],
  port: ["পোর্ট"],
  "megapixel, mp": ["মেগাপিক্সেল", "মেগা পিক্সেল", "এমপি"],
  "hard disk, hdd": ["হার্ড ডিস্ক", "হার্ডডিক্স", "হার্ড ডিক্স", "হার্ড ড্রাইভ", "হার্ডড্রাইভ", "এইচডিডি"],
  ssd: ["এসএসডি"],
  "memory card": ["মেমোরি কার্ড", "মেমরি কার্ড", "মেমোরী কার্ড", "মেমরী কার্ড", "মেমোরিকার্ড"],
  "pen drive, pendrive": ["পেনড্রাইভ", "পেন ড্রাইভ", "পেন্ড্রাইভ"],
  usb: ["ইউএসবি"],
  hdmi: ["এইচডিএমআই"],
  monitor: ["মনিটর"],
  tv: ["টিভি", "টেলিভিশন"],
  projector: ["প্রজেক্টর", "প্রোজেক্টর"],
  speaker: ["স্পিকার", "স্পীকার"],
  "microphone, mic": ["মাইক্রোফোন", "মাইক"],
  headphone: ["হেডফোন"],
  cable: ["ক্যাবল", "কেবল"],
  connector: ["কানেক্টর", "কানেকটর", "কানেক্টার"],
  "fiber, fibre": ["ফাইবার"],
  rack: ["র্যাক"],
  stand: ["স্ট্যান্ড"],
  computer: ["কম্পিউটার"],
  motherboard: ["মাদারবোর্ড"],
  ram: ["র্যাম"],
  printer: ["প্রিন্টার"],
  toner: ["টোনার"],
  laptop: ["ল্যাপটপ", "লেপটপ"],
  keyboard: ["কিবোর্ড", "কীবোর্ড", "কি বোর্ড"],
  mouse: ["মাউস"],
  webcam: ["ওয়েবক্যাম", "ওয়েব ক্যাম"],
  telephone: ["টেলিফোন"],
  phone: ["ফোন"],
  alarm: ["অ্যালার্ম", "এলার্ম", "এ্যালার্ম"],
  sensor: ["সেন্সর"],
  charger: ["চার্জার"],
};

/** Common CCTV and IT brands, as shops write them. */
export const BANGLA_BRAND_NAMES: Readonly<Record<string, readonly string[]>> = {
  hikvision: ["হিকভিশন", "হিকভিসন", "হাইকভিশন", "হাইকভিসন", "হিক ভিশন", "হাইক ভিশন"],
  dahua: ["দাহুয়া", "ডাহুয়া", "দাহোয়া"],
  "uniview, unv": ["ইউনিভিউ", "ইউনি ভিউ", "ইউএনভি"],
  ezviz: ["ইজভিজ", "ইজিভিজ", "ইজ ভিজ", "ইজেডভিজ"],
  imou: ["আইমু", "ইমু", "আইমউ"],
  zkteco: ["জেডকেটেকো", "জেডকে টেকো", "জেড কে টেকো", "জেডকে"],
  tiandy: ["টিয়ান্ডি", "তিয়ান্ডি"],
  jovision: ["জোভিশন"],
  "tp-link, tplink": ["টিপি লিংক", "টিপিলিংক", "টিপি লিঙ্ক", "টিপিলিঙ্ক", "টি পি লিংক", "টি পি লিঙ্ক"],
  "d-link, dlink": ["ডি লিংক", "ডিলিংক", "ডি লিঙ্ক", "ডিলিঙ্ক"],
  tenda: ["টেন্ডা", "টেনডা"],
  netgear: ["নেটগিয়ার"],
  netis: ["নেটিস"],
  cudy: ["কুডি"],
  ruijie: ["রুইজি"],
  cisco: ["সিসকো", "সিস্কো"],
  huawei: ["হুয়াওয়ে", "হুয়াওয়েই", "হুয়াই"],
  mikrotik: ["মাইক্রোটিক", "মাইক্রো টিক"],
  grandstream: ["গ্র্যান্ডস্ট্রিম"],
  toshiba: ["তোশিবা", "টোশিবা", "তোসিবা"],
  seagate: ["সিগেট", "সীগেট"],
  "western digital, wd": ["ওয়েস্টার্ন ডিজিটাল", "ডব্লিউডি"],
  adata: ["এডাটা", "অ্যাডাটা"],
  sandisk: ["স্যানডিস্ক", "সানডিস্ক", "স্যান ডিস্ক"],
  samsung: ["স্যামসাং", "সামসাং", "স্যামসং"],
  sony: ["সনি", "সোনি"],
  philips: ["ফিলিপস", "ফিলিপ্স"],
  panasonic: ["প্যানাসনিক", "পেনাসনিক"],
  lenovo: ["লেনোভো", "লিনোভো"],
  dell: ["ডেল"],
  hp: ["এইচপি", "এইচ পি"],
  canon: ["ক্যানন", "কেনন"],
  logitech: ["লজিটেক"],
  ugreen: ["ইউগ্রিন"],
  xiaomi: ["শাওমি", "শাওমী", "সাওমি"],
  apollo: ["অ্যাপোলো", "এপোলো"],
  hamko: ["হ্যামকো", "হামকো"],
};

/**
 * A size with its unit: names write it as one word ("5MP", "8CH", "64GB"), which the two words
 * "5 mp" do not find. [unit, its long form, Bangla spellings, the sizes the catalogue uses].
 */
const BANGLA_UNITS: readonly (readonly [
  string,
  string | null,
  readonly string[],
  readonly number[],
])[] = [
  ["mp", "megapixel", ["মেগাপিক্সেল", "এমপি"], [1, 2, 3, 4, 5, 6, 8, 12]],
  ["ch", "channel", ["চ্যানেল"], [4, 8, 16, 32, 64]],
  ["gb", null, ["জিবি", "গিগাবাইট"], [4, 8, 16, 32, 64, 128, 256, 512]],
  ["tb", null, ["টিবি", "টেরাবাইট"], [1, 2, 3, 4, 6, 8, 10, 12, 16]],
];

const banglaDigits = (n: number) => String(n).replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)]!);

/** The lists as Meilisearch synonyms: Bangla spelling → its English words. */
export function banglaSynonyms(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  // The query has the number in Bangla digits when a Bangla word follows it (`banglaQuery`).
  for (const [unit, long, bangla, sizes] of BANGLA_UNITS) {
    for (const n of sizes) {
      const english = [`${n}${unit}`, `${n} ${unit}`, ...(long ? [`${n} ${long}`] : [])];
      for (const word of bangla) out[`${banglaDigits(n)} ${word}`] = english;
    }
  }
  for (const [english, bangla] of Object.entries({
    ...BANGLA_PRODUCT_WORDS,
    ...BANGLA_BRAND_NAMES,
  })) {
    for (const spelling of bangla) out[spelling.normalize("NFC")] = english.split(", ");
  }
  return out;
}
