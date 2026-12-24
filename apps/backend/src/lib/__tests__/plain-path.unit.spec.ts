import { hasNul, hasValidPath } from "../plain-path";

const valid = (originalUrl: string) => hasValidPath({ originalUrl, url: originalUrl } as never);

describe("request paths must be valid", () => {
  it("accepts what RFC 3986 allows, and percent-encoded text", () => {
    for (const path of [
      "/",
      "/store/products/",
      "/store/x/a-b_c.d~e!$&'()*+,;=:@f",
      `/store/x/${encodeURIComponent("সিসিটিভি ক্যামেরা")}`,
      `/admin/x/${encodeURIComponent('Price list (1) #2 "new".csv')}`,
      "/store/x/caf%c3%a9",
    ]) {
      expect([path, valid(path)]).toEqual([path, true]);
    }
  });

  it("does not look at the query string", () => {
    expect(valid('/store/products?q=ক "x" [1]')).toBe(true);
  });

  it("refuses every other character", () => {
    for (let code = 0; code < 256; code++) {
      const char = String.fromCharCode(code);
      if (/[A-Za-z0-9\-._~!$&'()*+,;=:@/?]/.test(char)) continue;
      expect([code, valid(`/store/a${char}b`)]).toEqual([code, false]);
    }
    for (const path of [
      "/store/ক",
      "/store/a%",
      "/store/a%4",
      "/store/a%zz",
      "/store/a%e0",
      "/store/a%00b",
    ]) {
      expect([path, valid(path)]).toEqual([path, false]);
    }
  });

  it("refuses a target that is not a path", () => {
    for (const target of ["*", "", "store/x", "http://shop.test/store/x", "?x=1"]) {
      expect([target, valid(target)]).toEqual([target, false]);
    }
  });
});

describe("texts in a body", () => {
  it("finds a NUL character in every text and key", () => {
    for (const body of [
      "a\0b",
      { name: "\0" },
      { items: [1, null, { note: "a\0" }] },
      { metadata: { "a\0b": true } },
    ]) {
      expect([body, hasNul(body)]).toEqual([body, true]);
    }
  });

  it("accepts every other body, also a deeply nested one", () => {
    let deep: unknown = "ক্যামেরা\n\t";
    for (let i = 0; i < 100_000; i++) deep = [deep];
    for (const body of [undefined, null, {}, "", { a: 1, b: [true, "\\u0000", "%00"] }, deep]) {
      expect(hasNul(body)).toBe(false);
    }
  });
});
