import { describe, expect, it } from "vitest";
import { assignHandles, baseSlug, RESERVED_PATHS, type SlugInput } from "../src/slug.ts";
import { slugify } from "../src/text.ts";

const p = (over: Partial<SlugInput>): SlugInput => ({
  erp_id: 1,
  name: "",
  brandName: null,
  modelNumber: null,
  realCode: null,
  ...over,
});

describe("slugify (messy ERP names)", () => {
  it.each([
    ["UNV IPC3612LB-AF28K-DL", "unv-ipc3612lb-af28k-dl"],
    ["  DAHUA   DH-HAC-T1A21P-U-IL-A  ", "dahua-dh-hac-t1a21p-u-il-a"],
    ["¾” PVC PIPE", "3-4-inch-pvc-pipe"],
    ["1 ½” HOSE PIPE", "1-1-2-inch-hose-pipe"],
    ["CHAINA 22'' LED TV", "chaina-22-inch-led-tv"],
    ["TIME & ATTENDANCE TERMINAL MB460", "time-and-attendance-terminal-mb460"],
    ["DS-7732NXI-K4(D)", "ds-7732nxi-k4-d"],
    ["NVR-N110-8A0E (10 CH NVR ( 1 HDD )", "nvr-n110-8a0e-10-ch-nvr-1-hdd"],
    ["DAHUA APOLLO DH-BP3EW-4G || DH-BP3EW-4G", "dahua-apollo-dh-bp3ew-4g-dh-bp3ew-4g"],
    ["Café ½ ?page=2&id=7", "cafe-1-2-page-2-and-id-7"],
  ])("%s → %s", (input, expected) => {
    const slug = slugify(input);
    expect(slug).toBe(expected);
    expect(slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });
});

describe("baseSlug", () => {
  it("is brand + model number", () => {
    expect(baseSlug(p({ brandName: "Uniview", modelNumber: "IPC3612LB-AF28K-DL" }))).toBe(
      "uniview-ipc3612lb-af28k-dl",
    );
  });
  it("does not repeat the brand when the model starts with it", () => {
    expect(baseSlug(p({ brandName: "TP-Link", modelNumber: "TP-LINK TL-SG116" }))).toBe(
      "tp-link-tl-sg116",
    );
  });
  it("falls back to the name without a model number", () => {
    expect(baseSlug(p({ name: 'CAMERA STAND 10"', brandName: null }))).toBe("camera-stand-10-inch");
  });
});

describe("assignHandles", () => {
  it("lets category handles win and suffixes the product with its code", () => {
    const out = assignHandles([p({ erp_id: 5, name: "NVR", realCode: "NVR-X1" })], ["nvr"]);
    expect(out.get(5)).toEqual({ handle: "nvr-nvr-x1", base: "nvr", suffix: "code" });
  });

  it("never takes a reserved storefront path", () => {
    const out = assignHandles([p({ erp_id: 1, name: "Brand" })], []);
    expect(RESERVED_PATHS).toContain("brand");
    expect(out.get(1)!.handle).toBe("brand-2");
  });

  it("is unique and deterministic: lower ERP id keeps the clean handle", () => {
    const rows = [
      p({ erp_id: 9, brandName: "Hikvision", modelNumber: "DS-2CD1067G2H-LIU" }),
      p({ erp_id: 3, brandName: "Hikvision", modelNumber: "DS-2CD1067G2H-LIU" }),
      p({ erp_id: 4, name: "BRB POWER CABLE" }),
      p({ erp_id: 7, name: "BRB POWER CABLE" }),
      p({ erp_id: 8, name: "BRB POWER CABLE" }),
    ];
    const out = assignHandles(rows, []);
    expect(out.get(3)!.handle).toBe("hikvision-ds-2cd1067g2h-liu");
    expect(out.get(9)!.handle).toBe("hikvision-ds-2cd1067g2h-liu-2");
    expect([4, 7, 8].map((id) => out.get(id)!.handle)).toEqual([
      "brb-power-cable",
      "brb-power-cable-2",
      "brb-power-cable-3",
    ]);
    const handles = [...out.values()].map((h) => h.handle);
    expect(new Set(handles).size).toBe(handles.length);
    expect(assignHandles([...rows].reverse(), [])).toEqual(out);
  });
});
