import { describe, expect, it } from "vitest";
import { banglaStatusField, banglaValue, hasContent } from "../src/payload/bangla-status.ts";

// The "Bangla: not translated" flag on CMS articles and pages (issue 580): the rule itself.
// The saves, the list filter and the migration's backfill run against Postgres in
// cms-local-api.test.ts.

const rich = (text: string) => ({ root: { children: [{ children: [{ text }] }] } });

describe("Bangla status", () => {
  it("content: text, a rich-text document with words, or at least one block", () => {
    for (const yes of ["লেখা", rich("লেখা"), [{ blockType: "section" }]])
      expect([yes, hasContent(yes)]).toEqual([yes, true]);
    for (const no of ["", "  ", null, undefined, [], {}, rich(""), rich("  "), 0])
      expect([no, hasContent(no)]).toEqual([no, false]);
  });

  it("the Bangla value after a save: the request's when it writes Bangla, else the stored one", () => {
    const stored = { title: { en: "Title", bn: "শিরোনাম" } };
    expect(banglaValue("title", "bn", { title: "নতুন" }, stored)).toBe("নতুন");
    expect(banglaValue("title", "bn", { title: "" }, stored)).toBe("");
    // An English save never carries Bangla: English text is not a translation.
    expect(banglaValue("title", "en", { title: "New title" }, stored)).toBe("শিরোনাম");
    expect(banglaValue("title", "en", { title: "New title" }, {})).toBeUndefined();
    expect(banglaValue("title", "en", { title: "New title" }, undefined)).toBeUndefined();
    // Every language in one request.
    expect(banglaValue("title", "all", { title: { en: "A", bn: "ক" } }, stored)).toBe("ক");
    expect(banglaValue("title", "all", { title: { en: "A" } }, stored)).toBeUndefined();
    expect(banglaValue("title", "all", {}, stored)).toBe("শিরোনাম");
  });

  it("the field: translated needs the title and one of the text fields; the request's value is ignored", () => {
    const field = banglaStatusField("title", ["body", "layout"]);
    const hook = (field as { hooks: { beforeChange: ((args: never) => string)[] } }).hooks
      .beforeChange[0]!;
    const run = (locale: string, siblingData: object, siblingDocWithLocales: object = {}) =>
      hook({ req: { locale }, siblingData, siblingDocWithLocales, value: "translated" } as never);
    expect(run("en", { title: "Title", body: "Text" })).toBe("missing");
    expect(run("bn", { title: "শিরোনাম" })).toBe("missing");
    expect(run("bn", { body: "লেখা" })).toBe("missing");
    expect(run("bn", { title: "শিরোনাম", body: "লেখা" })).toBe("translated");
    expect(run("bn", { title: "শিরোনাম", layout: [{}] })).toBe("translated");
    expect(run("en", { title: "T" }, { title: { bn: "শিরোনাম" }, body: { bn: "লেখা" } })).toBe(
      "translated",
    );
    expect((field as { admin: { readOnly: boolean } }).admin.readOnly).toBe(true);
  });
});
