import { describe, expect, it } from "vitest";
import { siteEditorHref, visibleRail } from "../src/lib/nav.ts";

describe("visibleRail", () => {
  it("hides a rail item whose menu path is blocked", () => {
    const labels = visibleRail(["/orders", "/settings/store"]).map((item) => item.label);
    expect(labels).not.toContain("Orders");
    expect(labels).not.toContain("Settings");
    expect(labels).toContain("Home");
    expect(labels).toContain("Catalogue");
  });

  it("keeps every item when nothing is hidden", () => {
    expect(visibleRail([])).toHaveLength(11);
  });
});

describe("siteEditorHref", () => {
  it("points at the CMS on the admin address and rejects a bad host", () => {
    expect(siteEditorHref("shop.example")).toBe("https://admin.shop.example/cms");
    expect(siteEditorHref("shop.example/cms")).toBeNull();
    expect(siteEditorHref("")).toBeNull();
  });
});
