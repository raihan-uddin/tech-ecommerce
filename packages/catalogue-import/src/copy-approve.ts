import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { validateContent } from "@technova/clients/content";
import { resolveImport } from "@technova/clients/import-config";
import { draftRowProblems, wordingProblems } from "./copy-drafts.ts";
import { layerCopyRows, loadOwnCopy, parseFeatures, toCopyCsv, type CopyRow } from "./copy.ts";
import { parseCsv } from "./csv.ts";

/**
 * The approve step for draft copy (#76, #77): rows staff marked `approved` in
 * `clients/<id>/import/copy-drafts.csv` go into the two files the existing importers read, and
 * nowhere else. The description, key specs and features go to `copy.csv` (copy.ts, read by the
 * import); `best_for`, `cons`, `in_box` and `summary_bn` go to `page-content.json` (the file
 * `import-page-content` takes). Nothing here touches a database or a shop.
 */
export const PAGE_CONTENT_FILE = "page-content.json";
const COPY_FILE = "copy.csv";

/** The draft columns that become product page content, in the importer's own key names. */
const LIST_KEYS = ["best_for", "cons", "in_box"] as const;
const PAGE_KEYS = [...LIST_KEYS, "summary_bn"] as const;
const COPY_KEYS = ["short_description", "key_specs", "features", "approved"] as const;

type PageProduct = { external_id: string; content?: Record<string, unknown> } & Record<
  string,
  unknown
>;
/** The file `import-page-content` reads; categories, brands and other keys pass through untouched. */
export type PageContentFile = { products?: PageProduct[] } & Record<string, unknown>;

export type Change = { file: string; field: string; before: string | null; after: string | null };
export type Outcome = {
  erp_id: string;
  /** `held`: already written with other text, needs `--replace`. `refused`: fails a check. */
  result: "added" | "replaced" | "unchanged" | "held" | "refused";
  approved: string;
  approved_by: string;
  changes: Change[];
  problems: string[];
};

const shown = (v: unknown) =>
  v === undefined ? null : Array.isArray(v) ? v.join("; ") : String(v);

/**
 * What approving does, without writing anything. `copyRows: null` leaves copy.csv out (a shop
 * without `ownCopy`): only the page content is planned.
 */
export function planApproval(input: {
  drafts: Record<string, string>[];
  erpIds: Set<number>;
  neverFetchHosts?: string[];
  /** The same catalogue's approved text in every other shop. */
  otherCopy: Record<string, string>[];
  copyRows: CopyRow[] | null;
  pageContent: PageContentFile;
  replace: boolean;
}): {
  outcomes: Outcome[];
  drafts: number;
  copyRows: CopyRow[] | null;
  pageContent: PageContentFile;
} {
  const seen = new Map<string, number>();
  for (const r of input.drafts) seen.set(r.erp_id ?? "", (seen.get(r.erp_id ?? "") ?? 0) + 1);
  const copyById = new Map((input.copyRows ?? []).map((r) => [r.erp_id, r]));
  const products = [...(input.pageContent.products ?? [])];
  const added: CopyRow[] = [];
  const outcomes: Outcome[] = [];

  for (const row of input.drafts) {
    if (row.status === "draft") continue;
    const erp_id = row.erp_id ?? "";
    const outcome: Outcome = {
      erp_id,
      result: "refused",
      approved: row.approved ?? "",
      approved_by: row.approved_by ?? "",
      changes: [],
      problems: [
        ...draftRowProblems(row, input.erpIds, input.neverFetchHosts),
        ...wordingProblems(row, input.otherCopy),
        ...(seen.get(erp_id)! > 1
          ? [`ERP id ${erp_id} is given more than once in the drafts`]
          : []),
      ],
    };
    outcomes.push(outcome);

    const at = products.findIndex((p) => String(p.external_id) === erp_id);
    const oldContent = at >= 0 ? (products[at]!.content ?? {}) : {};
    const content: Record<string, unknown> = {};
    for (const key of LIST_KEYS) {
      const items = parseFeatures(row[key] ?? "");
      // The importer only changes the keys it is given, and takes an empty list as "clear". So a
      // list never written is left out (staff text in the admin stays), and a list written
      // earlier and emptied since is written as [] so the old text leaves the shop too.
      if (items.length || key in oldContent) content[key] = items;
    }
    content.summary_bn = (row.summary_bn ?? "").trim();
    // The importer's own validation (the admin cards'): what it would refuse is refused here.
    const checked = validateContent("product_content", content);
    if (!checked.ok) outcome.problems.push(`page content: ${checked.error}`);

    const oldCopy = copyById.get(erp_id);
    const copyRow: CopyRow = {
      erp_id,
      // The drafts carry no store name: an approved name stays, an empty one keeps the catalogue's.
      name: oldCopy?.name ?? "",
      short_description: (row.short_description ?? "").trim(),
      key_specs: (row.key_specs ?? "").trim(),
      features: (row.features ?? "").trim(),
      approved: row.approved ?? "",
    };
    if (input.copyRows && outcome.problems.length === 0) {
      try {
        loadOwnCopy([copyRow], input.erpIds, COPY_FILE);
      } catch (e) {
        outcome.problems.push((e as Error).message);
      }
    }
    if (outcome.problems.length) continue;

    if (input.copyRows)
      for (const field of COPY_KEYS)
        if (oldCopy?.[field] !== copyRow[field])
          outcome.changes.push({
            file: COPY_FILE,
            field,
            before: oldCopy?.[field] ?? null,
            after: copyRow[field],
          });
    for (const field of PAGE_KEYS)
      if (JSON.stringify(oldContent[field]) !== JSON.stringify(content[field]))
        outcome.changes.push({
          file: PAGE_CONTENT_FILE,
          field,
          before: shown(oldContent[field]),
          after: shown(content[field]),
        });

    // Text already written for this product (a copy.csv row, or any of the four page keys) is
    // only ever changed on purpose.
    const overwrites =
      (!!oldCopy && outcome.changes.some((c) => c.file === COPY_FILE)) ||
      outcome.changes.some((c) => c.file === PAGE_CONTENT_FILE && c.before !== null);
    if (outcome.changes.length === 0) outcome.result = "unchanged";
    else if (overwrites && !input.replace) {
      outcome.result = "held";
      outcome.problems.push("already approved with other text; pass --replace to overwrite it");
    } else {
      outcome.result = overwrites ? "replaced" : "added";
      if (input.copyRows) added.push(copyRow);
      const rest = Object.fromEntries(
        Object.entries(oldContent).filter(([k]) => !(PAGE_KEYS as readonly string[]).includes(k)),
      );
      const product = { ...products[at], external_id: erp_id, content: { ...rest, ...content } };
      if (at >= 0) products[at] = product;
      else products.push(product);
    }
  }

  return {
    outcomes,
    drafts: input.drafts.filter((r) => r.status === "draft").length,
    copyRows: input.copyRows && layerCopyRows(input.copyRows, added),
    pageContent: { ...input.pageContent, products },
  };
}

const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8")) as unknown;

/**
 * Run the approve step for one client's files under `clientsDir`. Returns the lines to print and
 * whether every approved row went through (`ok: false` when a row was refused or held).
 */
export async function approveCopy(opts: {
  client: string;
  /** Another `clients/` folder than the repo's (tests). */
  clientsDir?: string;
  dryRun?: boolean;
  replace?: boolean;
  pageContentOnly?: boolean;
}): Promise<{ lines: string[]; ok: boolean }> {
  const source = resolveImport(opts.client, opts.clientsDir);
  const cfg = source.config as { research: string; neverFetchHosts?: string[]; ownCopy?: boolean };
  const rel = (file: string) => relative(source.root, file);
  const draftsPath = join(source.ownDir, "copy-drafts.csv");
  const copyPath = join(source.ownDir, COPY_FILE);
  const pagePath = join(source.ownDir, PAGE_CONTENT_FILE);
  if (!existsSync(draftsPath)) throw new Error(`${rel(draftsPath)} not found`);

  const lines: string[] = [];
  const withCopy = !opts.pageContentOnly;
  if (withCopy && cfg.ownCopy !== true) {
    const why = `${opts.client}: import.json has no "ownCopy": true, and the import refuses a ${COPY_FILE} without it`;
    if (!opts.dryRun)
      throw new Error(
        `${why}. Switching it on is the owner's decision (see "Approve step" in the import README). ` +
          `Use --dry-run to see the plan, or --page-content-only to write ${PAGE_CONTENT_FILE} alone.`,
      );
    lines.push(`note: ${why}; a run without --dry-run stops here.`);
  }

  // Shops selling the same catalogue: only there does an ERP id mean the same product.
  const clientsDir = join(source.ownDir, "..", "..");
  const otherCopy = readdirSync(clientsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name !== opts.client)
    .filter((d) => existsSync(join(clientsDir, d.name, "import", "import.json")))
    .filter((d) => resolveImport(d.name, clientsDir).dir === source.dir)
    .map((d) => join(clientsDir, d.name, "import", COPY_FILE))
    .filter((file) => existsSync(file))
    .flatMap((file) => parseCsv(readFileSync(file, "utf8")));

  const erpIds = new Set(
    (readJson(join(source.root, cfg.research)) as { id: number }[]).map((p) => p.id),
  );
  const plan = planApproval({
    drafts: parseCsv(readFileSync(draftsPath, "utf8")),
    erpIds,
    neverFetchHosts: cfg.neverFetchHosts,
    otherCopy,
    copyRows: !withCopy
      ? null
      : existsSync(copyPath)
        ? (parseCsv(readFileSync(copyPath, "utf8")) as CopyRow[])
        : [],
    pageContent: existsSync(pagePath) ? (readJson(pagePath) as PageContentFile) : {},
    replace: opts.replace === true,
  });

  const count = (result: Outcome["result"]) =>
    plan.outcomes.filter((o) => o.result === result).length;
  lines.push(
    `${rel(draftsPath)}: ${plan.outcomes.length} marked approved, ${plan.drafts} still draft`,
  );
  for (const o of plan.outcomes) {
    const who = o.problems.length ? "" : ` (approved ${o.approved} by ${o.approved_by})`;
    lines.push(`  ${o.result.padEnd(9)} ERP ${o.erp_id}${who}`);
    for (const p of o.problems) lines.push(`    ${p}`);
    if (o.result === "unchanged") continue;
    for (const c of o.changes)
      lines.push(
        opts.dryRun
          ? `    ${c.file} ${c.field}: ${c.before === null ? "" : `${JSON.stringify(c.before)} -> `}${c.after === "" ? "(emptied: cleared in the shop on the next import-page-content)" : JSON.stringify(c.after)}`
          : `    ${c.file} ${c.field}${c.after === "" ? " (emptied: cleared in the shop on the next import-page-content)" : ""}`,
      );
  }
  lines.push(
    `summary: ${count("added")} added, ${count("replaced")} replaced, ${count("unchanged")} unchanged, ` +
      `${count("held")} held (need --replace), ${count("refused")} refused, ${plan.drafts} still draft`,
  );

  // Only a file with a changed row is written, so a second run leaves both files as they are.
  const changed = plan.outcomes.filter((o) => o.result === "added" || o.result === "replaced");
  const touches = (file: string) => changed.some((o) => o.changes.some((c) => c.file === file));
  const writes: [string, string, number][] = [];
  if (plan.copyRows && touches(COPY_FILE))
    writes.push([copyPath, toCopyCsv(plan.copyRows), plan.copyRows.length]);
  if (touches(PAGE_CONTENT_FILE)) {
    const prettier = await import("prettier");
    const json = await prettier.format(JSON.stringify(plan.pageContent), {
      ...(await prettier.resolveConfig(pagePath)),
      parser: "json",
    });
    writes.push([pagePath, json, plan.pageContent.products?.length ?? 0]);
  }
  if (!writes.length) lines.push("nothing to write");
  for (const [file, text, products] of writes) {
    if (!opts.dryRun) writeFileSync(file, text);
    lines.push(
      `${opts.dryRun ? "[dry-run] would write" : "wrote"} ${rel(file)} (${products} products)`,
    );
  }
  if (writes.length && !opts.dryRun)
    lines.push(
      `Next: ${withCopy ? "run the import and the loader, then " : ""}import-page-content file=${pagePath} (dry-run first).`,
    );
  return { lines, ok: count("held") + count("refused") === 0 };
}
