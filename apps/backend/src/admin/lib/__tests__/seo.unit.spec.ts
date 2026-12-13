import { tokenFromPaste } from "../seo";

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
