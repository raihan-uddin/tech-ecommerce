import { cleanNotice } from "../return-notice";

describe("cleanNotice", () => {
  it("removes control and text-direction characters, keeps line breaks and tabs", () => {
    expect(cleanNotice("a\u0000b\u0007c\u001Bd\u007Fe\u0085f\u009Fg")).toBe("abcdefg");
    expect(cleanNotice("one\ntwo\tthree")).toBe("one\ntwo\tthree");
    expect(cleanNotice("\u202Eevil\u202C \u2066x\u2069 \u200Fok")).toBe("evil x \u200Fok");
    expect(cleanNotice("a\u000Bb\u000Cc")).toBe("abc");
  });

  it("keeps Bangla and trims; only hidden characters or spaces is no message", () => {
    expect(cleanNotice("  ফেরত গ্রহণ করা হয়নি  ")).toBe("ফেরত গ্রহণ করা হয়নি");
    expect(cleanNotice("\u202E\u0001 ")).toBeNull();
    expect(cleanNotice("")).toBeNull();
    expect(cleanNotice(null)).toBeNull();
    expect(cleanNotice(undefined)).toBeNull();
  });

  it("cleans before the length is counted", () => {
    const text = cleanNotice("x".repeat(500) + "\u202E".repeat(20));
    expect([...text!].length).toBe(500);
  });
});
