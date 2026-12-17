import {
  decodeUploadContent,
  extractBannerUrls,
  filenameFromUrl,
  generatedStorageKey,
  isPublicMediaUrl,
  matchesMediaSearch,
  MediaValidationError,
  normalizeAlt,
  normalizeTags,
  pdfProblem,
  productDocuments,
  sanitizeFilename,
  sniffLibraryImage,
  titleFromFilename,
} from "../media";

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const png = Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), Buffer.alloc(8)]);
const webp = Buffer.concat([
  Buffer.from("RIFF", "latin1"),
  Buffer.alloc(4),
  Buffer.from("WEBP", "latin1"),
]);
const avif = Buffer.concat([
  Buffer.from([0, 0, 0, 0x14]),
  Buffer.from("ftypavif", "latin1"),
  Buffer.alloc(8),
]);

describe("sniffLibraryImage (issue 808)", () => {
  it("accepts JPEG, PNG, WebP and AVIF by their first bytes", () => {
    expect(sniffLibraryImage(jpeg)).toEqual({ mime: "image/jpeg", ext: "jpg" });
    expect(sniffLibraryImage(png)).toEqual({ mime: "image/png", ext: "png" });
    expect(sniffLibraryImage(webp)).toEqual({ mime: "image/webp", ext: "webp" });
    expect(sniffLibraryImage(avif)).toEqual({ mime: "image/avif", ext: "avif" });
  });

  it("refuses GIF, SVG, HTML, PDF, text and empty files, whatever they are named", () => {
    for (const bytes of [
      "GIF89a\x01\x00",
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      "<!doctype html><script>alert(1)</script>",
      "%PDF-1.7\n",
      "just text, named photo.jpg",
      "",
    ]) {
      expect(sniffLibraryImage(Buffer.from(bytes, "latin1"))).toBeNull();
    }
  });
});

describe("file names and keys", () => {
  it("keeps the name for display only: no path, no traversal, the verified extension", () => {
    expect(sanitizeFilename("../../etc/passwd", "jpg")).toBe("passwd.jpg");
    expect(sanitizeFilename("C:\\temp\\..\\evil.html", "png")).toBe("evil.png");
    expect(sanitizeFilename("photo.php.jpg", "webp")).toBe("photo.php.webp");
    expect(sanitizeFilename("bad\u0000name\n.png", "png")).toBe("badname.png");
    expect(sanitizeFilename("   ", "jpg")).toBe("image.jpg");
    expect(sanitizeFilename("ক্যামেরা ছবি.png", "png")).toBe("image.png");
    expect(sanitizeFilename("a".repeat(300), "jpg").length).toBeLessThanOrEqual(104);
  });

  it("generates flat, unique storage keys that never contain the uploaded name", () => {
    const a = generatedStorageKey("png");
    const b = generatedStorageKey("png");
    expect(a).toMatch(/^media-[0-9a-f-]{36}\.png$/);
    expect(a).not.toBe(b);
    expect(a).not.toMatch(/[\\/]/);
  });

  it("reads a display name from a URL", () => {
    expect(filenameFromUrl("https://media.example.test/products/a-b-1200.webp?v=2")).toBe(
      "a-b-1200.webp",
    );
    expect(filenameFromUrl("https://media.example.test/")).toBe("image.jpg");
  });
});

describe("isPublicMediaUrl", () => {
  it("accepts http(s) and root-relative public addresses", () => {
    expect(isPublicMediaUrl("https://media.example.test/a.webp")).toBe(true);
    expect(isPublicMediaUrl("http://localhost:9000/static/a.jpg")).toBe(true);
    expect(isPublicMediaUrl("/brand/banners/a.webp")).toBe(true);
  });

  it("refuses private, scheme-relative, data, script and malformed values", () => {
    for (const bad of [
      "",
      "//evil.example.test/a.png",
      "javascript:alert(1)",
      "data:image/png;base64,AAAA",
      "r2-private://exports/a.csv",
      "https://media.example.test/private/exports/a.png",
      "/private/a.png",
      "not a url",
      "ftp://x.test/a.png",
    ]) {
      expect({ bad, ok: isPublicMediaUrl(bad) }).toEqual({ bad, ok: false });
    }
  });
});

describe("alt text and tags", () => {
  it("keeps trimmed English and Bangla alt text, and null when both are empty", () => {
    expect(normalizeAlt({ en: " Dome camera ", bn: " ডোম ক্যামেরা " })).toEqual({
      en: "Dome camera",
      bn: "ডোম ক্যামেরা",
    });
    expect(normalizeAlt({ en: "", bn: "  " })).toBeNull();
    expect(normalizeAlt(["x"])).toBeNull();
    expect(normalizeAlt(null)).toBeNull();
    expect(normalizeAlt({ en: "x".repeat(300) })!.en).toHaveLength(200);
  });

  it("trims, drops empty and repeated tags (any case), and caps the list", () => {
    expect(normalizeTags([" CCTV ", "cctv", "", 5, "NVR"])).toEqual(["CCTV", "NVR"]);
    expect(normalizeTags("nope")).toEqual([]);
    expect(normalizeTags(Array.from({ length: 40 }, (_, i) => `t${i}`))).toHaveLength(20);
  });
});

describe("extractBannerUrls", () => {
  it("finds the image fields of banners and campaign pages, with the nearest title", () => {
    const value = {
      lists: [
        {
          title: { en: "Winter sale" },
          slides: [
            { image: "https://media.example.test/a.webp", imageMobile: "/brand/banners/m.webp" },
            { imageBn: "https://media.example.test/bn.webp", note: "https://x.test/skip.png" },
          ],
        },
      ],
    };
    const found = extractBannerUrls(value, "home_banners", "Home banner");
    expect(found.map((f) => f.url).sort()).toEqual([
      "/brand/banners/m.webp",
      "https://media.example.test/a.webp",
      "https://media.example.test/bn.webp",
    ]);
    expect(found.every((f) => f.title.startsWith("Winter sale"))).toBe(true);
  });

  it("ignores private and non-URL values and non-objects", () => {
    expect(
      extractBannerUrls({ image: "r2-private://x.png", imageMobile: 5 }, "k", "Label"),
    ).toEqual([]);
    expect(extractBannerUrls(null, "k", "Label")).toEqual([]);
  });
});

describe("matchesMediaSearch", () => {
  const item = {
    filename: "hik-dome.webp",
    url: "https://media.example.test/products/hik-dome-800.webp",
    alt: { en: "Hikvision dome", bn: "হিকভিশন ডোম" },
    tags: ["dome", "Hikvision"],
  };
  const used = [
    { type: "product" as const, id: "p1", title: "Hikvision DS-2CD", handle: "ds-2cd" },
  ];

  it("matches name, address, alt text in both languages, tags and the product that uses it", () => {
    for (const q of ["HIK-dome", "products/hik", "dome", "হিকভিশন", "hikvision", "ds-2cd", " "]) {
      expect({ q, hit: matchesMediaSearch(item, used, q) }).toEqual({ q, hit: true });
    }
    expect(matchesMediaSearch(item, used, "dahua")).toBe(false);
    expect(matchesMediaSearch(item, [], "ds-2cd")).toBe(false);
  });
});

describe("decodeUploadContent", () => {
  it("decodes base64 and refuses anything else", () => {
    expect(decodeUploadContent(jpeg.toString("base64"), "a.jpg").equals(jpeg)).toBe(true);
    for (const bad of ["", "not base64!!", "a b", "<svg>", 5, null]) {
      expect(() => decodeUploadContent(bad, "a.jpg")).toThrow(MediaValidationError);
    }
  });

  it("refuses a string too long for the size limit before decoding it", () => {
    expect(() => decodeUploadContent("A".repeat(15 * 1024 * 1024), "big.pdf")).toThrow(
      /exceeds the 10 MB limit/,
    );
  });
});

const pdfBytes = (extra = "") =>
  Buffer.from(
    `%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n% ${"x".repeat(40)}\n${extra}%%EOF\n`,
    "latin1",
  );

describe("pdfProblem (issue 808)", () => {
  it("accepts a well-formed PDF, also with a Windows line ending and version 2.0", () => {
    expect(pdfProblem(pdfBytes())).toBeNull();
    expect(
      pdfProblem(Buffer.from(pdfBytes().toString("latin1").replace("1.7\n", "2.0\r\n"), "latin1")),
    ).toBeNull();
    expect(pdfProblem(pdfBytes("<< /Note (JSON and JSX text) >>\n"))).toBeNull();
  });

  it("refuses a file that does not start as a PDF, is cut off, or is too small", () => {
    expect(pdfProblem(Buffer.from("<html>" + pdfBytes().toString("latin1"), "latin1"))).toMatch(
      /does not start/,
    );
    expect(pdfProblem(Buffer.from(" " + pdfBytes().toString("latin1"), "latin1"))).toMatch(
      /does not start/,
    );
    expect(pdfProblem(Buffer.from("%PDF-3.0\n" + "x".repeat(100) + "%%EOF", "latin1"))).toMatch(
      /does not start/,
    );
    expect(
      pdfProblem(Buffer.from(pdfBytes().toString("latin1").replace("%%EOF\n", ""), "latin1")),
    ).toMatch(/cut off/);
    expect(pdfProblem(Buffer.from("%PDF-1.4\n%%EOF", "latin1"))).toMatch(/too small/);
  });

  it("refuses a PDF with JavaScript, launch, embedded-file or rich-media actions", () => {
    for (const bad of [
      "<< /S /JavaScript /JS (x) >>",
      "<< /JS (app.alert(1)) >>",
      "<< /S /Launch /F (a.exe) >>",
      "<< /Type /EmbeddedFile >>",
      "<< /Subtype /RichMedia >>",
    ]) {
      expect({ bad, problem: pdfProblem(pdfBytes(bad + "\n")) }).toEqual({
        bad,
        problem: expect.stringMatching(/contains/),
      });
    }
  });
});

describe("product documents", () => {
  it("titles a document from its file name", () => {
    expect(titleFromFilename("DS-2CD2143G2 datasheet.pdf")).toBe("DS-2CD2143G2 datasheet");
    expect(titleFromFilename("user_manual_v2.pdf")).toBe("user manual v2");
    expect(titleFromFilename(".pdf")).toBe("Document");
  });

  it("reads only well-formed entries from a product's metadata", () => {
    const meta = {
      documents: [
        {
          media_id: "med_1",
          url: "https://m.test/a.pdf",
          title: { en: "Manual", bn: "ম্যানুয়াল" },
          size_bytes: 10,
        },
        { media_id: "med_2", url: "https://m.test/b.pdf", title: { en: "Card", bn: "" } },
        { media_id: "med_3", url: 5, title: { en: "Bad" } },
        { url: "https://m.test/c.pdf", title: { en: "No id" } },
        null,
        "x",
      ],
    };
    expect(productDocuments(meta)).toEqual([
      {
        media_id: "med_1",
        url: "https://m.test/a.pdf",
        title: { en: "Manual", bn: "ম্যানুয়াল" },
        size_bytes: 10,
      },
      { media_id: "med_2", url: "https://m.test/b.pdf", title: { en: "Card" }, size_bytes: null },
    ]);
    for (const none of [null, undefined, {}, { documents: "x" }])
      expect(productDocuments(none)).toEqual([]);
  });
});
