import { describe, expect, it } from "vitest";
import type { MergedProduct } from "../src/merge.ts";
import {
  findImage,
  findModelImage,
  imageExt,
  looksBlocked,
  pageHasModel,
  readSources,
  robotsAllows,
  upsertSource,
  worklist,
} from "../src/photos.ts";

describe("robots.txt", () => {
  const robots = `User-agent: Googlebot
Disallow: /

User-agent: *
Disallow: /Products/Dedicated/
Disallow: */error/404.aspx
Allow: /Products/Dedicated/public/
Disallow: /*.pdf$
`;
  it("applies the * group, longest match wins", () => {
    expect(robotsAllows(robots, "/Products/Network_Cameras/IPC1/")).toBe(true);
    expect(robotsAllows(robots, "/Products/Dedicated/IP_Camera/")).toBe(false);
    expect(robotsAllows(robots, "/Products/Dedicated/public/x")).toBe(true);
  });
  it("handles * wildcards and $ anchors without blocking everything", () => {
    expect(robotsAllows(robots, "/en/error/404.aspx")).toBe(false);
    expect(robotsAllows(robots, "/files/a.pdf")).toBe(false);
    expect(robotsAllows(robots, "/files/a.pdf.html")).toBe(true);
  });
  it("allows everything when there is no robots.txt", () => {
    expect(robotsAllows("", "/anything")).toBe(true);
  });
  it("respects a site-wide disallow", () => {
    expect(robotsAllows("User-agent: *\nDisallow: /\n", "/img/a.png")).toBe(false);
  });
});

describe("page parsing", () => {
  it("detects bot challenges instead of working around them", () => {
    expect(looksBlocked(200, "<script src='https://gcaptcha.example/x.js'>")).toBe(true);
    expect(looksBlocked(403, "")).toBe(true);
    expect(looksBlocked(200, "<html>product</html>")).toBe(false);
  });
  it("reads og:image in either attribute order", () => {
    expect(findImage('<meta property="og:image" content="/i/a.png">', "https://x.com/p/")).toBe(
      "https://x.com/i/a.png",
    );
    expect(
      findImage('<meta content="https://c.com/b.jpg" name="twitter:image">', "https://x.com/"),
    ).toBe("https://c.com/b.jpg");
  });
  it("finds a model-labelled image and skips dimension drawings", () => {
    const html = `downFile('https://cdn.x/d.png','IPC1-AB_Dimensions_1.png')
      downFile('https://cdn.x/2.png','IPC1-AB_HD_Image_2.png')
      downFile('https://cdn.x/1.png','IPC1-AB_HD_Image_1.png')`;
    expect(findModelImage(html, "https://x.com/", "IPC1-AB")).toBe("https://cdn.x/1.png");
    expect(findModelImage(html, "https://x.com/", "OTHER-9")).toBeNull();
  });
  it("needs the exact model on the page", () => {
    expect(pageHasModel("<h1>DGS-1008A Switch</h1>", "DGS-1008A")).toBe(true);
    expect(pageHasModel("<h1>DGS-1005A Switch</h1>", "DGS-1008A")).toBe(false);
  });
  it("identifies image bytes", () => {
    expect(imageExt(new Uint8Array([0xff, 0xd8, 0xff]))).toBe("jpg");
    expect(imageExt(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe("png");
    expect(imageExt(new TextEncoder().encode("<html>"))).toBeNull();
  });
});

describe("photo-sources.csv", () => {
  it("keeps one row per ERP id, sorted, latest wins", () => {
    const row = (erp_id: number, status: "downloaded" | "blocked") => ({
      erp_id,
      brand: "B",
      model_number: "M, 1",
      status,
      source_page: "https://x",
      image_url: "",
      retrieved_on: "2026-12-03",
      note: "",
    });
    const first = upsertSource([], row(9, "blocked"));
    const second = upsertSource(readSources(first), row(2, "downloaded"));
    const third = upsertSource(readSources(second), row(9, "downloaded"));
    expect(readSources(third).map((r) => [r.erp_id, r.status, r.model_number])).toEqual([
      [2, "downloaded", "M, 1"],
      [9, "downloaded", "M, 1"],
    ]);
  });
});

describe("worklist", () => {
  const p = (erp_id: number, over: Partial<MergedProduct>): MergedProduct =>
    ({
      erp_id,
      published: true,
      metadata: { needs_photo: true },
      brand: { name: "B", handle: "b", source: "research" },
      model_number: "M1",
      sold_120d: 0,
      category: { handle: "cable-connectors" },
      ...over,
    }) as MergedProduct;
  it("orders by sales, then category leaders, and skips done or unmatchable rows", () => {
    const list = worklist(
      [
        p(1, {}),
        p(2, { sold_120d: 5 }),
        p(3, { category: { handle: "nvr" } as MergedProduct["category"] }),
        p(4, { model_number: null }),
        p(5, { metadata: {} }),
        p(6, {}),
      ],
      new Set([6]),
    );
    expect(list.map((x) => x.erp_id)).toEqual([2, 3, 1]);
  });
});
