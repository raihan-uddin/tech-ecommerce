import {
  formatBytes,
  inKeptVersion,
  MAX_IMAGE_BYTES,
  uploadProblem,
  usageSummary,
  usageTitle,
} from "../media";

const file = (over: Partial<{ name: string; type: string; size: number }> = {}) => ({
  name: "a.png",
  type: "image/png",
  size: 1000,
  ...over,
});

describe("uploadProblem (issue 808)", () => {
  it("accepts JPEG, PNG, WebP and AVIF within the size limit", () => {
    for (const type of ["image/jpeg", "image/png", "image/webp", "image/avif"]) {
      expect(uploadProblem(file({ type }))).toBeNull();
    }
    expect(uploadProblem(file({ size: MAX_IMAGE_BYTES }))).toBeNull();
    // A PDF may be up to 10 MB, an image only 5.
    expect(
      uploadProblem(file({ name: "a.pdf", type: "application/pdf", size: 9 * 1024 * 1024 })),
    ).toBeNull();
    expect(uploadProblem(file({ type: "image/png", size: 9 * 1024 * 1024 }))?.en).toMatch(/5 MB/);
    expect(
      uploadProblem(file({ name: "b.pdf", type: "application/pdf", size: 11 * 1024 * 1024 }))?.en,
    ).toMatch(/10 MB/);
  });

  it("says why a file cannot be added, in both languages, naming the file", () => {
    for (const bad of [
      file({ name: "logo.svg", type: "image/svg+xml" }),
      file({ name: "anim.gif", type: "image/gif" }),
      file({ name: "x.html", type: "text/html" }),
      file({ name: "noext", type: "" }),
    ]) {
      const p = uploadProblem(bad);
      expect(p?.en).toContain(bad.name);
      expect(p?.en).toMatch(/only JPEG, PNG, WebP or AVIF images and PDF documents/);
      expect(p?.bn).toContain(bad.name);
    }
    expect(uploadProblem(file({ size: 0 }))?.en).toMatch(/empty/);
    expect(uploadProblem(file({ size: MAX_IMAGE_BYTES + 1 }))?.en).toMatch(/larger than 5 MB/);
  });
});

describe("formatBytes", () => {
  it("writes sizes in plain units", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2 KB");
    expect(formatBytes(1.5 * 1024 * 1024)).toBe("1.5 MB");
    for (const unknown of [null, undefined, -1, Number.NaN]) {
      expect(formatBytes(unknown)).toBe("—");
    }
  });
});

describe("usageSummary", () => {
  const u = (title: string) => ({ type: "product" as const, id: title, title });
  const more = (n: number) => `and ${n} more`;
  it("lists up to two places and counts the rest", () => {
    expect(usageSummary([], more)).toBe("");
    expect(usageSummary([u("A")], more)).toBe("A");
    expect(usageSummary([u("A"), u("B")], more)).toBe("A, B");
    expect(usageSummary([u("A"), u("B"), u("C"), u("D")], more)).toBe("A, B and 2 more");
  });
});

describe("names of places (issue 1970)", () => {
  const live = { type: "theme" as const, id: "live", title: "Live theme", title_bn: "লাইভ থিম" };
  it("a name in both languages; without a Bangla name the same one", () => {
    expect(usageTitle(live)).toEqual({ en: "Live theme", bn: "লাইভ থিম" });
    expect(usageTitle({ type: "product", id: "p", title: "Dome" })).toEqual({
      en: "Dome",
      bn: "Dome",
    });
  });

  it("only a kept version needs the extra line", () => {
    expect(inKeptVersion([live])).toBe(false);
    expect(inKeptVersion([live, { ...live, id: "version-3" }])).toBe(true);
  });
});
