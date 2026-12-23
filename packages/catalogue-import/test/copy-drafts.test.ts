// #76, #77: draft copy stays a draft, is sourced, and is not another shop's wording.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DRAFT_COLUMNS,
  MAX_FIVE_GRAM_SHARE,
  draftRowProblems,
  textOverlap,
  wordingProblems,
} from "../src/copy-drafts.ts";
import { parseCsv } from "../src/csv.ts";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const importDirs = readdirSync(join(repoRoot, "clients"), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => join(repoRoot, "clients", d.name, "import"));
const read = (file: string) => parseCsv(readFileSync(file, "utf8"));

const good = {
  erp_id: "7",
  brand: "Acme",
  model_number: "X-1",
  short_description: "A 2MP camera for coaxial recorders.",
  key_specs: "Resolution: 2 MP; Power: 12 V DC",
  features: "Smart IR; Switchable output",
  best_for: "Shops",
  cons: "",
  in_box: "",
  summary_bn: "কোএক্সিয়াল রেকর্ডারের জন্য 2MP ক্যামেরা।",
  source_url: "https://maker.example/products/x-1",
  retrieved_on: "2026-12-24",
  status: "draft",
  approved: "",
  approved_by: "",
};
const ids = new Set([7]);

describe("draftRowProblems", () => {
  it("passes a sourced, unapproved draft", () => {
    expect(draftRowProblems(good, ids)).toEqual([]);
  });

  it.each(["owner", "manager", "content_seo"])("passes a row approved on a date by %s", (by) => {
    const row = { ...good, status: "approved", approved: "2026-12-26", approved_by: by };
    expect(draftRowProblems(row, ids)).toEqual([]);
  });

  it.each([
    [{ approved: "", approved_by: "owner" }, "approval date"],
    [{ approved: "2026-02-30", approved_by: "owner" }, "approval date"],
    [{ approved: "2026-12-26", approved_by: "" }, "never a name"],
    [{ approved: "2026-12-26", approved_by: "Rahim Uddin" }, "never a name"],
    [{ approved: "2026-12-26", approved_by: "rahim" }, "never a name"],
    [{ approved: "2026-12-26", approved_by: "ALI" }, "never a name"],
    [{ approved: "2026-12-26", approved_by: "RAJU" }, "never a name"],
    [{ approved: "2026-12-26", approved_by: "MR" }, "never a name"],
    [{ approved: "2026-12-26", approved_by: "Owner" }, "never a name"],
  ])("refuses an approval with %j", (change, reason) => {
    const problems = draftRowProblems({ ...good, status: "approved", ...change }, ids);
    expect(problems.join(" | ")).toContain(reason);
  });

  it.each([
    [{ erp_id: "8" }, "unknown"],
    [{ status: "yes" }, "status must be"],
    [{ approved: "2026-12-24" }, `"approved" must be empty in a draft`],
    [{ approved_by: "owner" }, `"approved_by" must be empty in a draft`],
    [{ source_url: "http://maker.example/x-1" }, "https"],
    [{ source_url: "https://assets.blocked.example/x-1" }, "never-fetch"],
    [{ summary_bn: "A camera." }, "no Bangla"],
    [{ summary_bn: "২MP ক্যামেরা।" }, "Bangla digits"],
    [{ key_specs: "2 MP" }, "Label: value"],
    [{ short_description: "The best camera for shops." }, "unbacked"],
    [{ features: "1 year warranty" }, "warranty"],
    [{ best_for: "Low-cost upgrades" }, "Low-cost"],
    [{ best_for: "Low cost upgrades" }, "Low cost"],
    [{ short_description: "A cheap camera for coaxial recorders." }, "cheap"],
    [{ features: "Affordable; Smart IR" }, "Affordable"],
    [{ best_for: "Budget installs" }, "Budget"],
    [{ summary_bn: "দাম ৳5,000 টাকা।" }, "price"],
    [{ cons: "Lens not stated" }, "internal wording"],
  ])("refuses %j", (change, reason) => {
    const problems = draftRowProblems({ ...good, ...change }, ids, ["blocked.example"]);
    expect(problems.join(" | ")).toContain(reason);
  });
  it("a PoE or power budget is a spec, not a price claim", () => {
    const row = { ...good, key_specs: "PoE budget: 36 W", features: "Power budget of 110 W" };
    expect(draftRowProblems(row, ids)).toEqual([]);
  });
});

describe("wordingProblems", () => {
  const t = (from: number, to: number, p = "t") =>
    Array.from({ length: to - from + 1 }, (_, i) => `${p}${from + i}`).join(" ");
  const theirs = [{ erp_id: "7", short_description: t(1, 12) }];
  const mine = (text: string) => wordingProblems({ erp_id: "7", short_description: text }, theirs);

  it("allows 30% of the five-word sequences and refuses more (owner, 24 Dec 2026)", () => {
    expect(MAX_FIVE_GRAM_SHARE).toBe(0.3);
    // Seven of their words in a row are three shared sequences: 3 of 10, then 3 of 9.
    expect(mine(`${t(1, 7)} ${t(1, 7, "own")}`)).toEqual([]);
    expect(mine(`${t(1, 7)} ${t(1, 6, "own")}`).join()).toContain("33% of its five-word");
  });

  it("refuses one shared sentence, however small the share", () => {
    const row = {
      erp_id: "7",
      short_description: `It records sound and video. ${t(1, 40, "own")}`,
    };
    const other = [{ erp_id: "7", short_description: "it records sound, and video! Then more." }];
    expect(wordingProblems(row, other).join()).toContain("1 shared sentence");
  });

  it("only compares the same product", () => {
    expect(wordingProblems({ erp_id: "8", short_description: t(1, 12) }, theirs)).toEqual([]);
  });
});

describe("textOverlap", () => {
  const theirs =
    "The X-1 is a 2MP bullet camera with 30 m infrared. It has a built-in microphone and PoE.";

  it("counts a repeated sentence whatever its case or punctuation", () => {
    const o = textOverlap("Outdoor use. it has a built-in microphone, and PoE!", theirs);
    expect(o.sharedSentences).toBe(1);
  });

  it("gives the share of five-word sequences found in the other text", () => {
    expect(textOverlap(theirs, theirs).fiveGramShare).toBe(1);
    const own = "Mounted at a gate, this camera lights 30 m in infrared and records sound.";
    expect(textOverlap(own, theirs)).toEqual({ sharedSentences: 0, fiveGramShare: 0 });
  });

  it("keeps decimals whole, so 2.8 mm is not 2 and 8", () => {
    expect(textOverlap("a 2.8 mm lens sees wide", "a 2 8 mm lens sees wide").fiveGramShare).toBe(0);
  });
});

describe.each(importDirs.filter((d) => existsSync(join(d, "copy-drafts.csv"))))(
  "%s/copy-drafts.csv",
  (dir) => {
    const drafts = read(join(dir, "copy-drafts.csv"));
    const cfg = JSON.parse(readFileSync(join(dir, "import.json"), "utf8")) as {
      research: string;
      neverFetchHosts?: string[];
    };
    const erpIds = new Set(
      (JSON.parse(readFileSync(join(repoRoot, cfg.research), "utf8")) as { id: number }[]).map(
        (p) => p.id,
      ),
    );
    // The same catalogue's approved text in every other shop (clients/<other>/import/copy.csv).
    const others = importDirs
      .filter((d) => d !== dir && existsSync(join(d, "copy.csv")))
      .flatMap((d) => read(join(d, "copy.csv")));

    it("has the documented columns and one row per product", () => {
      expect(Object.keys(drafts[0] ?? {})).toEqual([...DRAFT_COLUMNS]);
      expect(new Set(drafts.map((r) => r.erp_id)).size).toBe(drafts.length);
    });

    it("every row is a sourced draft, or approved with a date and an approver, with no prices or promises", () => {
      const bad = drafts.flatMap((r) =>
        draftRowProblems(r, erpIds, cfg.neverFetchHosts).map((p) => `ERP ${r.erp_id}: ${p}`),
      );
      expect(bad).toEqual([]);
    });

    it("no description repeats another shop's text for the same product", () => {
      const bad = drafts.flatMap((r) =>
        wordingProblems(r, others).map((p) => `ERP ${r.erp_id}: ${p}`),
      );
      expect(bad).toEqual([]);
    });
  },
);
