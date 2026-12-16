import { sameSiteCanonical } from "../seo-canonical";

// Issue 304: a canonical override is a path on this site; a full URL of this shop is kept as
// its path, anything else is left for the shared rule to refuse.
describe("sameSiteCanonical", () => {
  const domains = ["shop.example.com"];
  const staging = "https://staging.shop.example.com";

  it("a full URL of this shop becomes its path", () => {
    expect(sameSiteCanonical("https://shop.example.com/dahua-ipc", domains, staging)).toBe(
      "/dahua-ipc",
    );
    expect(sameSiteCanonical(" https://www.shop.example.com/bn/x ", domains, staging)).toBe(
      "/bn/x",
    );
    expect(sameSiteCanonical("https://staging.shop.example.com/x", domains, staging)).toBe("/x");
  });

  it("other domains, queries, fragments and paths are left as they are", () => {
    for (const v of [
      "https://evil.example/x",
      "https://shop.example.com.evil.example/x",
      "https://shop.example.com/x?utm=1",
      "https://shop.example.com/x#top",
      "https://user:pw@shop.example.com/x",
      "/already-a-path",
      "",
      5,
    ]) {
      expect(sameSiteCanonical(v, domains, staging)).toBe(v);
    }
  });
});
