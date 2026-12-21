import { reportState, tokenFromPaste } from "../seo";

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
