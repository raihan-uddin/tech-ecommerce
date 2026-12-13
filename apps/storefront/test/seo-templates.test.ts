import { emptySeoTemplates } from "@technova/clients/seo-templates";
import { beforeEach, describe, expect, it, vi } from "vitest";

const settings = vi.fn();
vi.mock("../src/lib/data/settings.ts", () => ({ getStorefrontSettings: () => settings() }));

const { seoTemplates } = await import("../src/lib/seo-templates.ts");

describe("page titles from SEO Center templates (issue 514)", () => {
  beforeEach(() => settings.mockReset());

  it("renders the saved template for the page type and language", async () => {
    const t = emptySeoTemplates();
    t.category.title = { en: "{category} prices", bn: "{category}-এর দাম" };
    settings.mockResolvedValue({ seo_templates: t });
    expect((await seoTemplates("category", "en"))("title", { category: "NVR" })).toBe("NVR prices");
    expect((await seoTemplates("category", "bn"))("title", { category: "NVR" })).toBe("NVR-এর দাম");
  });

  it("leaves the built-in text in place when nothing is saved or the backend is down", async () => {
    settings.mockResolvedValue({ seo_templates: emptySeoTemplates() });
    expect((await seoTemplates("product", "en"))("title", { name: "Cam" })).toBeUndefined();
    settings.mockResolvedValue(null);
    expect((await seoTemplates("product", "en"))("description", { name: "Cam" })).toBeUndefined();
  });
});
