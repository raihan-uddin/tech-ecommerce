import { hasTypeWord, isAcronym, tidyName, type NameBrand } from "./text.ts";

/** One product: the name live in the shop and the name the loader builds from the file now. */
export type NameInput = {
  handle: string;
  /** The name now on the live product. */
  current: string;
  brand: NameBrand;
  /** The loader's name: owner override > approved copy > research > ERP name in the shop's pattern. */
  loaderName: string;
};

export type NameRow = {
  handle: string;
  current: string;
  proposed: string;
  changed: boolean;
  /** Why a person must look: an owner override row may be needed. */
  unresolved: string;
};

/**
 * Shouted text: the letters are all capitals once model codes (words with a digit), the product's
 * own brand as the brands file writes it, and the acronyms the normaliser keeps are set aside.
 * "DBC EPON ONU" is correct as written; "DBC FIBRE ROUTER" is not.
 */
const looksAllCaps = (s: string, brand: NameBrand) => {
  const brandWords = new Set(brand?.name.split(/\s+/));
  const letters = s
    .split(/\s+/)
    .filter((w) => !/\d/.test(w) && !brandWords.has(w))
    .flatMap((w) => w.split(/[^A-Za-z]+/))
    .filter((w) => !isAcronym(w))
    .join("");
  return letters.length >= 4 && letters === letters.toUpperCase();
};

/**
 * Proposed name = the loader's name (`catalogue_merged.json`), so an owner override or approved
 * copy always wins and nothing here re-words a name the loader did not touch. Only the title is
 * compared: the handle is never an output, so no URL moves (the loader's copy refresh writes
 * `title` and never `handle`).
 */
export function nameReport(inputs: NameInput[]): NameRow[] {
  return inputs.map((i) => {
    const proposed = i.loaderName;
    const problems: string[] = [];
    if (!hasTypeWord(proposed)) problems.push("no type word");
    if (looksAllCaps(proposed, i.brand)) problems.push("still all caps");
    if (tidyName(proposed, i.brand) !== proposed) problems.push("not stable under the normaliser");
    return {
      handle: i.handle,
      current: i.current,
      proposed,
      changed: proposed !== i.current,
      unresolved: problems.join("; "),
    };
  });
}

const cell = (v: string | boolean) => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function nameReportCsv(rows: NameRow[]): string {
  const head = "handle,current name,proposed name,changed?,needs owner";
  const lines = rows.map((r) =>
    [r.handle, r.current, r.proposed, r.changed ? "yes" : "no", r.unresolved].map(cell).join(","),
  );
  return `${[head, ...lines].join("\n")}\n`;
}
