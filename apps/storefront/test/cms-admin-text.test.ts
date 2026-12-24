import { readdirSync, readFileSync } from "node:fs";
import config from "@payload-config";
import type { Block, Field, SanitizedConfig } from "payload";
import ts from "typescript";
import { beforeAll, describe, expect, it } from "vitest";
import { say } from "../src/lib/cms/admin-text.ts";

// Every text of ours in the CMS admin has Bangla (issue 1804). Two checks: the config Payload
// really uses (a field without a label gets an English one from its name there), and the source
// files, for messages.

let cms: SanitizedConfig;
beforeAll(async () => {
  cms = await config;
});

/** Why this is not a text in both languages, or null. A function is one of Payload's own texts. */
function problem(text: unknown): string | null {
  if (typeof text === "function") return null;
  if (typeof text === "string") return `only "${text}"`;
  const { en, "bn-BD": bn } = (text ?? {}) as Record<string, string | undefined>;
  if (!en?.trim() || !bn?.trim()) return "a language is missing";
  if (/[০-৯]/.test(bn)) return `Bangla digits in "${bn}"`;
  if (bn !== bn.normalize("NFC")) return `not NFC: "${bn}"`;
  // The same text twice is right only for names such as "SEO" and "LinkedIn URL".
  return /[ঀ-৿]/.test(bn) || /^(SEO|\w+ URL)$/.test(bn) ? null : `no Bangla in "${bn}"`;
}

/** Payload's own fields on accounts, uploads and drafts: some have an English label, not shown. */
const PAYLOADS_OWN = new Set(["id", "_status", "createdAt", "updatedAt", "blockName", "sessions"]);
const notShown = (field: Field) =>
  ("hidden" in field && field.hidden) || (field.admin as { hidden?: boolean } | undefined)?.hidden;

function check(where: string, texts: Record<string, unknown>): string[] {
  return Object.entries(texts).flatMap(([name, text]) => {
    const wrong = problem(text);
    return wrong ? [`${where} ${name}: ${wrong}`] : [];
  });
}

function checkFields(where: string, fields: readonly Field[]): string[] {
  return fields.flatMap((field) => {
    if ("name" in field && (PAYLOADS_OWN.has(field.name) || notShown(field))) return [];
    const at = "name" in field ? `${where}.${field.name}` : where;
    const found: string[] = [];
    // A row has no label; a group without a name may have one, a collapsible section always does.
    const label = "label" in field ? field.label : undefined;
    if (field.type !== "ui" && ("name" in field || field.type === "collapsible" || label))
      found.push(...check(at, { label }));
    const description = (field.admin as { description?: unknown } | undefined)?.description;
    if (description !== undefined) found.push(...check(at, { description }));
    const placeholder = (field.admin as { placeholder?: unknown } | undefined)?.placeholder;
    if (placeholder !== undefined) found.push(...check(at, { placeholder }));
    if (field.type === "select" || field.type === "radio")
      for (const option of field.options)
        found.push(
          ...check(at, typeof option === "string" ? { option } : { [option.value]: option.label }),
        );
    if (field.type === "array" || field.type === "blocks")
      found.push(...check(at, { singular: field.labels?.singular, plural: field.labels?.plural }));
    if (field.type === "blocks")
      for (const block of field.blocks as Block[]) {
        found.push(...check(`${at}#${block.slug}`, { ...block.labels }));
        found.push(...checkFields(`${at}#${block.slug}`, block.fields));
      }
    if ("fields" in field) found.push(...checkFields(at, field.fields));
    if (field.type === "tabs")
      for (const tab of field.tabs) {
        found.push(...check(at, { tab: tab.label }), ...checkFields(at, tab.fields));
      }
    return found;
  });
}

describe("CMS labels and help texts", () => {
  it("every collection and global of ours is in both languages", () => {
    const collections = cms.collections.filter((c) => !c.slug.startsWith("payload-"));
    expect(collections.map((c) => c.slug)).toEqual(["pages", "posts", "authors", "media", "users"]);
    const wrong = [
      ...collections.flatMap((c) => [
        ...check(c.slug, { ...c.labels, group: c.admin.group }),
        ...(c.admin.description ? check(c.slug, { description: c.admin.description }) : []),
        ...checkFields(c.slug, c.fields),
      ]),
      ...cms.globals.flatMap((g) => [
        ...check(g.slug, { label: g.label, group: g.admin?.group }),
        ...(g.admin?.description ? check(g.slug, { description: g.admin.description }) : []),
        ...checkFields(g.slug, g.fields),
      ]),
    ];
    expect(wrong).toEqual([]);
  });

  it("every text of the article editor has Bangla, with the same {{…}}", () => {
    type Texts = { [name: string]: string | Texts };
    const { en, "bn-BD": bn } = cms.i18n.translations as Record<string, { lexical: Texts }>;
    const holes = (text: string) => text.match(/\{\{\w+\}\}/g) ?? [];
    const wrong = (at: string, english: Texts, bangla: Texts | undefined): string[] =>
      Object.entries(english).flatMap(([name, text]) => {
        const own = bangla?.[name];
        if (typeof text !== "string")
          return wrong(`${at}:${name}`, text, typeof own === "object" ? own : undefined);
        const found = check(`${at}:${name}`, { text: { en: text, "bn-BD": own } });
        if (typeof own === "string" && `${holes(own)}` !== `${holes(text)}`)
          found.push(`${at}:${name}: other {{…}}`);
        return found;
      });
    expect(Object.keys(en!.lexical)).toContain("heading");
    expect(wrong("lexical", en!.lexical, bn!.lexical)).toEqual([]);
    expect(wrong("x", { a: { b: "Heading {{n}}", c: "C" } }, { a: { b: "শিরোনাম" } })).toEqual([
      "x:a:b: other {{…}}",
      "x:a:c text: a language is missing",
    ]);
  });

  it("notices a field, an option and a list without Bangla", () => {
    const fields = [
      { name: "a", type: "text", label: "Only English" },
      { name: "b", type: "select", label: { en: "B", "bn-BD": "খ" }, options: ["one"] },
      { name: "c", type: "array", label: { en: "C", "bn-BD": "গ" }, fields: [] },
      { name: "d", type: "text", label: { en: "D", "bn-BD": "D" } },
      { name: "e", type: "radio", label: { en: "E", "bn-BD": "ঙ" }, options: ["one"] },
      { type: "collapsible", label: "Section", fields: [{ name: "f", type: "text", label: "F" }] },
      { type: "group", label: "Group", fields: [] },
      { type: "row", fields: [] },
    ] as unknown as Field[];
    expect(checkFields("x", fields).map((line) => line.split(":")[0])).toEqual([
      "x.a label",
      "x.b option",
      "x.c singular",
      "x.c plural",
      "x.d label",
      "x.e option",
      "x label",
      "x.f label",
      "x label",
    ]);
  });
});

/**
 * Settings, not texts. When the check below fails for code that nobody reads on a screen (a header,
 * a setting, a class name), add that exact text here. A text staff can read never goes here: write it
 * with `bilingual(en, bn)`.
 */
const SETTINGS = new Set(["private, no-store", "use client", "Lax"]);

/** Texts in the source that look like a sentence or a label, outside a text in both languages. */
function englishOnly(file: string, source: string): string[] {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const name = (node: ts.Expression) => node.getText(tree).replace(/^.*\./, "");
  const visit = (node: ts.Node) => {
    // Both languages, a log line, an error nobody but us reads, SQL, an import.
    if (ts.isCallExpression(node) && name(node.expression) === "bilingual") return;
    if (ts.isCallExpression(node) && /^(warn|info|error)$/.test(name(node.expression))) return;
    if (ts.isNewExpression(node) && name(node.expression) === "Error") return;
    if (ts.isTaggedTemplateExpression(node) || ts.isImportDeclaration(node)) return;
    if (ts.isTypeNode(node)) return;
    if (
      ts.isObjectLiteralExpression(node) &&
      node.properties.some((p) => p.name?.getText(tree) === '"bn-BD"')
    )
      return;
    if (ts.isJsxAttribute(node) && node.name.getText(tree) === "className") return;
    if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node) || ts.isJsxText(node)) {
      const text = ts.isTemplateExpression(node)
        ? [node.head, ...node.templateSpans.map((span) => span.literal)]
            .map((n) => n.text)
            .join("…")
        : node.text;
      // Two words in a row, or one word with a capital.
      if (SETTINGS.has(text)) return;
      if (/[A-Za-z]{2,},? [a-z]{2,}/.test(text) || /^\s*[A-Z][a-z]+\s*$/.test(text))
        found.push(`${file}: ${text.trim()}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

describe("CMS messages", () => {
  it("no English-only text in src/payload, the menu link checks or the preview link", () => {
    const src = new URL("../src/", import.meta.url);
    const files = readdirSync(new URL("payload/", src), { recursive: true, encoding: "utf8" })
      // enabled.ts: start-up messages for whoever installs the CMS, in the server log only.
      .filter((f) => /\.tsx?$/.test(f) && !f.startsWith("migrations") && f !== "enabled.ts")
      .map((f) => `payload/${f}`);
    expect(files.length).toBeGreaterThan(15);
    const found = [...files, "lib/cms/menu-target.ts", "app/api/cms-preview/route.ts"].flatMap(
      (f) => englishOnly(f, readFileSync(new URL(f, src), "utf8")),
    );
    expect(found).toEqual([]);
  });

  it("notices an English-only message", () => {
    const source = `
      if (a) throw new APIError("Ask the owner.", 400);
      if (b) return "Required";
      if (c) return \`"\${slug}" is taken\`;
      if (d) return say(req, bilingual("Fine", "ঠিক আছে"));`;
    expect(englishOnly("x.ts", source)).toHaveLength(3);
  });

  it("answers in the admin's language, in English when it is not known", () => {
    const text = { en: "Page", "bn-BD": "পেজ" };
    expect(say({ i18n: { language: "bn-BD" } }, text)).toBe("পেজ");
    expect([say({ i18n: { language: "en" } }, text), say(undefined, text)]).toEqual([
      "Page",
      "Page",
    ]);
  });
});
