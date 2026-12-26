import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Downloads, downloadSize } from "../src/components/product/Downloads.tsx";

const labels = { title: "Downloads", pdf: "PDF", newTab: "opens in a new tab" };

describe("downloadSize (issue 808)", () => {
  it("writes a size in KB or MB, and nothing when unknown", () => {
    expect(downloadSize(null)).toBe("");
    expect(downloadSize(0)).toBe("");
    expect(downloadSize(100)).toBe("1 KB");
    expect(downloadSize(820 * 1024)).toBe("820 KB");
    expect(downloadSize(1.5 * 1024 * 1024)).toBe("1.5 MB");
  });
});

describe("Downloads block", () => {
  it("renders nothing without items", () => {
    expect(renderToStaticMarkup(<Downloads items={[]} labels={labels} />)).toBe("");
  });

  it("lists each PDF as a safe new-tab link with its title, type and size", () => {
    const html = renderToStaticMarkup(
      <Downloads
        labels={labels}
        items={[
          {
            url: "https://media.example.test/a.pdf",
            title: "Datasheet",
            titleLang: "en",
            bytes: 2 * 1024 * 1024,
          },
          {
            url: "https://media.example.test/b.pdf",
            title: "<b>Manual</b>",
            titleLang: "en",
            bytes: null,
          },
        ]}
      />,
    );
    expect(html).toContain("<h3");
    expect(html).toContain("Downloads");
    expect(html).toContain('href="https://media.example.test/a.pdf"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain("PDF · 2.0 MB");
    expect(html).toContain("opens in a new tab");
    // Titles are text, never markup; a PDF with no known size shows just its type.
    expect(html).toContain("&lt;b&gt;Manual&lt;/b&gt;");
    expect(html).not.toContain("<b>Manual</b>");
    expect(html).toMatch(/PDF<\/span>/);
  });

  it("uses only design tokens: no raw colours, sizes or sm: classes", () => {
    const html = renderToStaticMarkup(
      <Downloads
        labels={labels}
        items={[{ url: "https://m.test/a.pdf", title: "A", titleLang: "en", bytes: 1 }]}
      />,
    );
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\bsm:|\[\d+px\]/);
  });
});
