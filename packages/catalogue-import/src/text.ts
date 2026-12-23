const FRACTIONS: Record<string, string> = { "¼": " 1-4 ", "½": " 1-2 ", "¾": " 3-4 " };

/** Lowercase, hyphenated, ASCII-only URL slug (technical-seo-spec §2). */
export function slugify(input: string): string {
  return input
    .replace(/[¼½¾]/g, (c) => FRACTIONS[c] ?? " ")
    .replace(/(\d)\s*(["”″]|''|’’)/g, "$1 inch ")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");
}

/** Upper-case, single-spaced form used to match words (hyphens and punctuation become spaces). */
export function wordForm(input: string): string {
  return ` ${input
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim()} `;
}

/** Letters and digits only, upper-case: compares model numbers that differ in punctuation. */
export function compactForm(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Trim and collapse whitespace; keeps the staff-typed text otherwise unchanged. */
export function cleanName(input: string): string {
  return input.replace(/\s+/g, " ").trim();
}

/** Words kept in capitals when an ALL-CAPS ERP name is shown (issue 765), and special spellings. */
const ACRONYMS: Record<string, string> = {
  ...Object.fromEntries(
    (
      "AC AHD AI AMD AP AV BNC CC CCTV CH CPU CVBS CVI DC DH DVI DVR EPON FHD GB GPON GPS HD HDCVI " +
      "HDD HDMI HDTVI ID IP IPC IPS IR KVA KVM LAN LC LCD LED LSZH LTE MB MD MP NAS NFC NVR OLT " +
      "MIMO MU ONU OS OTG PABX PBX PC PIR PSU PT PTZ QHD RAM RF RFID SATA SC SD SE SFP SIM SMPS SSD STP TB TV " +
      "TVI UAE UHD UPS USB UTP VA VGA VPN WAN WDR XPON XVR"
    )
      .split(" ")
      .map((w) => [w, w]),
  ),
  POE: "PoE",
  WIFI: "Wi-Fi",
  "WI-FI": "Wi-Fi",
  CAT: "Cat",
  NVME: "NVMe",
  COLORVU: "ColorVu",
  WIZCOLOR: "WizColor",
  ACUSENSE: "AcuSense",
};
/** True for a word written the way the normaliser keeps it: "ONU", "PoE"; not "POE" or "Onu". */
export const isAcronym = (word: string) => ACRONYMS[word.toUpperCase()] === word;
/** Units after a number, in their usual case: 300MBPS → 300Mbps, 75HZ → 75Hz. */
const UNITS: Record<string, string> = {
  MBPS: "Mbps",
  GBPS: "Gbps",
  KBPS: "kbps",
  HZ: "Hz",
  KHZ: "kHz",
  MHZ: "MHz",
  GHZ: "GHz",
  AH: "Ah",
  MAH: "mAh",
  MM: "mm",
  CM: "cm",
  KG: "kg",
  PORT: "-Port",
  METER: " Meter",
};
const SMALL = new Set("A AN AND AT BY FOR IN OF ON OR THE TO WITH".split(" "));

/** One word of an ALL-CAPS name in display case: codes and acronyms stay, other words title. */
function displayWord(word: string, first: boolean): string {
  const [, pre = "", core = "", post = ""] = /^([^A-Za-z0-9]*)(.*?)([^A-Za-z0-9]*)$/.exec(word)!;
  if (!core) return word;
  const upper = core.toUpperCase();
  const unit = /^(\d+(?:\.\d+)?)([A-Z]+)$/.exec(upper);
  const counted = /^(\d+(?:\.\d+)?)-([A-Z]+)$/.exec(upper);
  let out: string;
  if (ACRONYMS[upper]) out = ACRONYMS[upper]!;
  else if (unit && UNITS[unit[2]!]) out = `${unit[1]}${UNITS[unit[2]!]}`;
  else if (counted)
    out = `${counted[1]}-${displayWord(counted[2]!, false)}`; // 24-PORT → 24-Port
  else if (/\d/.test(core))
    out = upper; // model codes and sizes: IPC2122LB, 2MP, 4CH, RJ45
  else if (/[-/]/.test(core))
    // FULL-COLOR → Full-Color, PAN/TILT → Pan/Tilt
    out = core
      .split(/([-/])/)
      .map((part, i) => (part === "-" || part === "/" ? part : displayWord(part, first && i === 0)))
      .join("");
  else if (!first && SMALL.has(upper)) out = core.toLowerCase();
  else out = upper.charAt(0) + upper.slice(1).toLowerCase();
  return `${pre}${out}${post}`;
}

/** True when the letters outside model codes are (almost) all capitals. */
function isAllCaps(name: string): boolean {
  const letters = name
    .split(/\s+/)
    .filter((w) => !/\d/.test(w))
    .join("")
    .replace(/[^A-Za-z]/g, "");
  if (letters.length < 3) return false;
  const caps = [...letters].filter((c) => c >= "A" && c <= "Z").length;
  return caps / letters.length > 0.8;
}

/**
 * ERP typos seen in the published names (issue 765), fixed as whole words. Only words that are
 * not a word in any other language or a model code; keep the list to proven typos.
 */
const WORD_FIXES: Record<string, string> = {
  APLIFIER: "Amplifier",
  BRODERLESS: "Borderless",
  CABEL: "Cable",
  CADR: "Card",
  CAMER: "Camera",
  HEADPHON: "Headphone",
  INCHI: "Inch",
  MACHIN: "Machine",
  OUDTOOR: "Outdoor",
  PINTER: "Printer",
  SPLITER: "Splitter",
  WERELESS: "Wireless",
};

/** The same word with its typo fixed, in the case it was written in. */
function fixWord(word: string): string {
  const [, pre = "", core = "", post = ""] = /^([^A-Za-z0-9]*)(.*?)([^A-Za-z0-9]*)$/.exec(word)!;
  const fix = WORD_FIXES[core.toUpperCase()];
  if (!fix) return word;
  const out =
    core === core.toUpperCase()
      ? fix.toUpperCase()
      : core === core.toLowerCase()
        ? fix.toLowerCase()
        : fix;
  return `${pre}${out}${post}`;
}

export type NameBrand = { name: string; aliases: string[] } | null;

/**
 * One name pattern for products named from the ERP (issue 765): the brand first and spelled the
 * canonical way ("UNV" → "Uniview", "TP LINK" → "TP-Link"), and an ALL-CAPS name in display case
 * (model codes, sizes and acronyms such as IP, HDCVI, PoE stay; units read 300Mbps, 75Hz). Only
 * whole words are taken for the brand: "DH-HAC-HDW1200RP" keeps its "DH-" (it is the model
 * code), while a brand glued to the code ("DAHUA-HAC-T1A21P") is split off. Without a known
 * brand (or Generic) only the case changes.
 */
export function displayName(input: string, brand: NameBrand): string {
  const name = cleanName(input);
  if (!name) return name;
  const words = name.split(" ").map(fixWord);
  const branded = !!brand && brand.name.toLowerCase() !== "generic";
  let rest = words;
  if (branded) {
    const spellings = [brand!.name, ...brand!.aliases];
    // The brand as written in the name, possibly over several words ("TP LINK", "F & D", "WD").
    // Whole words only: a model code such as "DH-HAC-HDW1200RP" never equals an alias.
    const compacts = new Set(spellings.map(compactForm).filter((c) => c.length >= 2));
    const glue = spellings.map((a) => a.toUpperCase()).filter((a) => /^[A-Z0-9]{3,}$/.test(a));
    rest = [];
    for (let i = 0; i < words.length;) {
      let taken = 0;
      for (let k = Math.min(3, words.length - i); k >= 1 && !taken; k--) {
        const c = words
          .slice(i, i + k)
          .map(compactForm)
          .join("");
        if (compacts.has(c)) taken = k;
      }
      if (taken) {
        i += taken;
        continue;
      }
      const w = words[i]!;
      // A brand glued to the code: "DAHUA-HAC-T1A21P" → "HAC-T1A21P".
      const g = glue.find((f) => w.toUpperCase().startsWith(`${f}-`) && w.length > f.length + 1);
      rest.push(g ? w.slice(g.length + 1) : w);
      i++;
    }
  }
  const caps = isAllCaps(name);
  const shown = rest.map((w, i) => (caps ? displayWord(w, i === 0 && !branded) : w));
  return cleanName(branded ? `${brand!.name} ${shown.join(" ")}` : shown.join(" "));
}

/** Names of things sold by length: only these get "3 M" / "5M" read as metres. */
const LENGTH_PRODUCT = /\b(cable|cord|extension|extender|hdmi|vga|usb|fib(?:er|re)|strip|wire)\b/i;

/**
 * The last pass on every name that is not an owner override (issue 765), so the ERP and research
 * names read alike. It never changes a model code: whole-word typos, a leading brand written
 * another way ("NETGEAR", "Gigalink", "UNV" → the brand's name), lengths ("3 M", "5M" on
 * cable-like names, "2 Meter" anywhere → "3 m", "40M IR" → "40 m IR"), "4 MP" → "4MP", "128GB" → "128 GB",
 * "22 inch" / "22INCH" → "22-inch", and two compound words written two ways ("Full-color",
 * "HD analog").
 */
export function tidyName(input: string, brand: NameBrand): string {
  let words = cleanName(input).split(" ").map(fixWord);
  if (brand && brand.name.toLowerCase() !== "generic" && words.length > 1) {
    const compacts = new Set([brand.name, ...brand.aliases].map(compactForm));
    for (let k = Math.min(3, words.length - 1); k >= 1; k--) {
      const lead = words.slice(0, k).join(" ");
      if (lead !== brand.name && compacts.has(compactForm(lead))) {
        words = [brand.name, ...words.slice(k)];
        break;
      }
    }
  }
  const name = words.join(" ");
  const unit = LENGTH_PRODUCT.test(name) ? "m|meters?|metres?" : "meters?|metres?";
  return name
    .replace(new RegExp(`(?<![\\w.-])(\\d+(?:\\.\\d+)?) ?(?:${unit})(?![\\w-])`, "gi"), "$1 m")
    .replace(/(?<![\w.-])(\d+(?:\.\d+)?) MP(?![\w-])/g, "$1MP")
    .replace(/(?<![\w.-])(\d{2,3}) ?M IR(?!\w)/g, "$1 m IR")
    .replace(/(?<![\w./-])(\d+(?:\.\d+)?)(GB|TB)(?![\w/])/g, "$1 $2")
    .replace(/(?<![\w./-])(\d+(?:\.\d+)?)(?: |-)?inch(?!\w)/gi, "$1-inch")
    .replace(/(?<![\w-])cat[- ]?(5e|6a|6|7|5)(?![\w-])/gi, (_m, g: string) => `Cat ${g}`)
    .replace(/\bFull-color\b/g, "Full-Color")
    .replace(/\bHD analog\b/g, "HD Analog");
}

/** Words that say what a product is; a name with none of them gets its category's type. */
const TYPE_WORD =
  /\b(camera|cam|bullet|dome|turret|eyeball|ptz|fisheye|cube|dvr|xvr|nvr|recorder|hdd|ssd|disk|drive|ups|ips|switch|router|monitor|tv|cable|phone|telephone|intercom|lock|mouse|keyboard|card|battery|adapter|connector|speaker|pabx|terminal|reader|bracket|box|rack|balun|kit|ap|onu)\b/i;

/** True when the name already says what the product is ("… Bullet Camera", "… DVR"). */
export function hasTypeWord(name: string): boolean {
  return TYPE_WORD.test(name);
}
