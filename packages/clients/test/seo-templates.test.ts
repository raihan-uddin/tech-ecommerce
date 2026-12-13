import { describe, expect, it } from "vitest";
import {
  emptySeoTemplates,
  renderTemplate,
  seoTemplateText,
  templateProblem,
} from "../src/seo-templates.ts";
import { validateSetting } from "../src/settings.ts";

const withTemplate = (
  type: "product" | "category",
  field: "title" | "description",
  en: string,
  bn = "",
) => {
  const t = emptySeoTemplates();
  t[type][field] = { en, bn };
  return t;
};

describe("SEO templates (issue 514)", () => {
  it("accepts the page type's own variables and plain text", () => {
    expect(templateProblem("product", "title", "{name} Price in Bangladesh")).toBeNull();
    expect(templateProblem("category", "description", "{category} at {store}: {count}")).toBeNull();
    expect(templateProblem("product", "title", "")).toBeNull();
  });

  it("rejects unknown variables, stray braces and over-long text", () => {
    expect(templateProblem("product", "title", "{model} price")).toMatch(
      /unknown variable \{model\}/,
    );
    // A title gets " | <shop>" from the layout: {store} is not a product title variable.
    expect(templateProblem("product", "title", "{name} | {store}")).toMatch(/\{store\}/);
    expect(templateProblem("product", "title", "{name price")).toMatch(/\{ or \}/);
    expect(templateProblem("product", "title", "{Name}")).toMatch(/\{ or \}/);
    expect(templateProblem("product", "title", "x".repeat(121))).toMatch(/longer than 120/);
  });

  it("renders variables and tidies spaces", () => {
    expect(
      renderTemplate(" {brand}  {category} price ", { brand: "", category: "IP Camera" }),
    ).toBe("IP Camera price");
  });

  it("gives the template text per language, else undefined for the built-in text", () => {
    const t = withTemplate("product", "title", "Buy {name} online", "{name} অনলাইনে কিনুন");
    expect(seoTemplateText(t, "product", "title", "en", { name: "Cam" })).toBe("Buy Cam online");
    expect(seoTemplateText(t, "product", "title", "bn", { name: "Cam" })).toBe("Cam অনলাইনে কিনুন");
    // No Bangla template: the built-in Bangla text, never the English template.
    const enOnly = withTemplate("product", "title", "Buy {name} online");
    expect(seoTemplateText(enOnly, "product", "title", "bn", { name: "Cam" })).toBeUndefined();
    expect(
      seoTemplateText(enOnly, "product", "description", "en", { name: "Cam" }),
    ).toBeUndefined();
    expect(seoTemplateText(null, "product", "title", "en", { name: "Cam" })).toBeUndefined();
  });

  it("falls back when a stored template is invalid or renders empty", () => {
    const bad = withTemplate("product", "title", "{model} price");
    expect(seoTemplateText(bad, "product", "title", "en", { name: "Cam" })).toBeUndefined();
    const empty = withTemplate("product", "title", "{name}");
    expect(seoTemplateText(empty, "product", "title", "en", { name: "" })).toBeUndefined();
  });

  it("the setting refuses an unknown variable and accepts a blank set", () => {
    expect(validateSetting("seo_templates", emptySeoTemplates()).ok).toBe(true);
    const bad = validateSetting("seo_templates", withTemplate("category", "title", "{name} list"));
    expect(bad.ok).toBe(false);
    expect(validateSetting("seo_templates", { ...emptySeoTemplates(), blog: {} }).ok).toBe(false);
  });
});
