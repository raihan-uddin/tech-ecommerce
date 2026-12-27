// #553: the category texts in clients/<id>/import/page-content.json are what import-page-content
// takes, in both languages, and are each shop's own wording.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { validateContent } from "@technova/clients/content";
import { resolveImport } from "@technova/clients/import-config";
import { safetyWordings } from "@technova/clients/safety-wording";
import { describe, expect, it } from "vitest";
import { textOverlap } from "../src/copy-drafts.ts";
import { parseCsv } from "../src/csv.ts";

type Category = { handle: string; content: { description: string; description_bn: string } };

const clientsDir = fileURLToPath(new URL("../../../clients", import.meta.url));
const shops = readdirSync(clientsDir, { withFileTypes: true })
  .filter((d) => existsSync(join(clientsDir, d.name, "import/page-content.json")))
  .map((d) => {
    const file = readFileSync(join(clientsDir, d.name, "import/page-content.json"), "utf8");
    const { categories = [] } = JSON.parse(file) as { categories?: Category[] };
    return { id: d.name, categories };
  });

/** A category may also carry only other keys (faqs, bottom text); an intro needs both languages. */
const withIntro = (categories: Category[]) =>
  categories.filter(({ content }) => content.description || content.description_bn);

/** Every text file of the other shops; a quote starts or ends a cell, so a sentence too. */
const textOfOthers = (id: string) =>
  readdirSync(clientsDir, { recursive: true, encoding: "utf8" })
    .filter((f) => !f.startsWith(`${id}/`) && f.includes("/") && /\.(md|csv|json)$/.test(f))
    .map((f) => readFileSync(join(clientsDir, f), "utf8").replace(/"/g, ". "))
    .join("\n");

describe.each(shops)("category texts of $id", ({ id, categories }) => {
  it("name each category of the shop's catalogue once", () => {
    const csv = join(resolveImport(id).dir, "categories.csv");
    const known = parseCsv(readFileSync(csv, "utf8")).map((c) => c.handle);
    const handles = categories.map((c) => c.handle);
    expect(handles.filter((h) => !known.includes(h))).toEqual([]);
    expect(new Set(handles).size).toBe(handles.length);
  });

  it.each(withIntro(categories))("$handle: accepted, in English and Bangla", ({ content }) => {
    expect(validateContent("category_content", content)).toEqual({ ok: true, value: content });
    expect(content.description).toMatch(/[a-z]/);
    expect(content.description_bn).toMatch(/[\u0985-\u09b9]/);
    const text = `${content.description}\n${content.description_bn}`;
    expect(text).toBe(text.normalize("NFC"));
    // Latin digits; no price, no typed phone number, no note to ourselves, no unfilled placeholder.
    expect(text).not.toMatch(/[০-৯]|৳|\b01\d{3}|ASK OWNER|\{\{/);
    expect(safetyWordings(text)).toEqual([]);
  });

  it("repeat no sentence of another shop", () => {
    const texts = withIntro(categories).map(
      ({ content }) => `${content.description}\n${content.description_bn}`,
    );
    expect(textOverlap(texts.join("\n"), textOfOthers(id)).sharedSentences).toBe(0);
  });
});
