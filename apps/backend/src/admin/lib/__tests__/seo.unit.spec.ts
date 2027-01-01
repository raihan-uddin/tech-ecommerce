import { canonicalWarning, cutText, reportState, tokenFromPaste } from "../seo";

describe("canonical warning (issue 1324)", () => {
  it("says something in both languages for each problem", () => {
    for (const problem of ["noindex", "redirected", "missing"] as const) {
      const w = canonicalWarning(problem);
      expect(w?.en).toBeTruthy();
      expect(w?.bn).toMatch(/[ঀ-৿]/);
    }
  });

  it("says nothing when the page is fine or not checked", () => {
    expect(canonicalWarning(null)).toBeNull();
    expect(canonicalWarning(undefined)).toBeNull();
  });
});

describe("report state (issue 1492)", () => {
  it("is never for no data or an empty snapshot", () => {
    expect(reportState(undefined)).toBe("never");
    expect(reportState({ last_outcome: "never", complete: false })).toBe("never");
  });

  it("is unfinished after an incomplete or failed run", () => {
    expect(reportState({ last_outcome: "incomplete", complete: false })).toBe("unfinished");
    expect(reportState({ last_outcome: "failed", complete: false })).toBe("unfinished");
  });

  it("is done after a successful run", () => {
    expect(reportState({ last_outcome: "success", complete: true })).toBe("done");
  });
});

describe("verification token paste (issue 526)", () => {
  it("takes the content of a pasted Google or Bing meta tag", () => {
    expect(tokenFromPaste('<meta name="google-site-verification" content="abc_DEF-123" />')).toBe(
      "abc_DEF-123",
    );
    expect(tokenFromPaste("<meta name='msvalidate.01' content='0123ABCD'>")).toBe("0123ABCD");
  });

  it("keeps a bare token, trimmed", () => {
    expect(tokenFromPaste("  abc_DEF-123 \n")).toBe("abc_DEF-123");
    expect(tokenFromPaste("")).toBe("");
  });
});

it("cuts a text at the limit, never through an emoji", () => {
  expect(cutText("camera", 80)).toBe("camera");
  expect(cutText("a".repeat(81), 80)).toBe("a".repeat(80));
  expect(cutText(`${"a".repeat(79)}😀`, 80)).toBe("a".repeat(79));
  expect(cutText(`${"a".repeat(78)}😀b`, 80)).toBe(`${"a".repeat(78)}😀`);
});
