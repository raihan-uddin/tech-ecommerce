import { describe, expect, it } from "vitest";
import { PANEL_PHOTOS, pickPanelPhotos, type PanelProduct } from "../src/lib/catalog/auth-panel.ts";

const p = (handle: string, category: string, extra: Partial<PanelProduct> = {}): PanelProduct => ({
  handle,
  thumbnail: `https://media.test/${handle}.png`,
  categories: [{ id: category }],
  ...extra,
});

describe("sign-in panel photos", () => {
  const cameras = ["cam-1", "cam-2", "cam-3", "cam-4"].map((h) => p(h, "pcat_ip"));
  const recorders = ["nvr-1", "nvr-2"].map((h) => p(h, "pcat_nvr"));
  const switches = ["sw-1"].map((h) => p(h, "pcat_switch"));
  const other = ["cable-1", "cable-2", "cable-3"].map((h) => p(h, "pcat_cable"));
  const groups = [["pcat_cctv", "pcat_ip"], ["pcat_nvr"], ["pcat_switch"]];

  it("one per preferred category in turn, then the rest; at most 8", () => {
    const photos = pickPanelPhotos([...cameras, ...recorders, ...switches, ...other], groups);
    expect(photos.map((u) => u.split("/").pop())).toEqual([
      "cam-1.png",
      "nvr-1.png",
      "sw-1.png",
      "cam-2.png",
      "nvr-2.png",
      "cam-3.png",
      "cam-4.png",
      "cable-1.png",
    ]);
    expect(photos).toHaveLength(PANEL_PHOTOS);
  });

  it("only products the shop shows in search: a photo, not flagged noindex", () => {
    const photos = pickPanelPhotos(
      [
        p("no-photo", "pcat_ip", { thumbnail: null }),
        p("needs-photo", "pcat_ip", { metadata: { needs_photo: true } }),
        p("noindex", "pcat_ip", { metadata: { seo_noindex: true } }),
        p("ok", "pcat_nvr"),
      ],
      groups,
    );
    expect(photos).toEqual(["https://media.test/ok.png"]);
  });

  it("the same photo is shown once; no products, no grid", () => {
    const shared = { thumbnail: "https://media.test/same.png" };
    expect(pickPanelPhotos([p("a", "x", shared), p("b", "y", shared)], [])).toEqual([
      "https://media.test/same.png",
    ]);
    expect(pickPanelPhotos([], groups)).toEqual([]);
  });

  it("without preferred categories, catalogue order", () => {
    expect(pickPanelPhotos(other, [], 2)).toEqual([
      "https://media.test/cable-1.png",
      "https://media.test/cable-2.png",
    ]);
  });
});
