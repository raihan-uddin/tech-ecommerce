import {
  previewKey,
  PreviewKeyMissingError,
  previewStartUrl,
  PREVIEW_LINK_TTL_MS,
  PREVIEW_TTL_MS,
  signPreviewToken,
  verifyPreviewToken,
} from "../theme-preview";

// Admin-only theme preview tokens (issue 358).
const key = previewKey({ COOKIE_SECRET: "unit-secret", NODE_ENV: "production" });
const NOW = Date.UTC(2026, 11, 18, 12);

describe("theme preview tokens", () => {
  it("round-trips: the user id and expiry come back, 30 minutes by default", () => {
    const { token, expires_at } = signPreviewToken("user_1", NOW, undefined, key);
    expect(expires_at).toBe(new Date(NOW + PREVIEW_TTL_MS).toISOString());
    expect(PREVIEW_TTL_MS).toBe(30 * 60 * 1000);
    const p = verifyPreviewToken(token, NOW + 1000, key);
    expect(p).toMatchObject({ v: 1, u: "user_1", exp: NOW + PREVIEW_TTL_MS });
  });

  it("refuses an expired token", () => {
    const { token } = signPreviewToken("user_1", NOW, 1000, key);
    expect(verifyPreviewToken(token, NOW + 999, key)).not.toBeNull();
    expect(verifyPreviewToken(token, NOW + 1000, key)).toBeNull();
  });

  it("refuses a token signed with another key, or with a changed payload", () => {
    const other = previewKey({ COOKIE_SECRET: "other-secret", NODE_ENV: "production" });
    const { token } = signPreviewToken("user_1", NOW, undefined, other);
    expect(verifyPreviewToken(token, NOW, key)).toBeNull();

    const good = signPreviewToken("user_1", NOW, undefined, key).token;
    const [, mac] = good.split(".");
    const forged = Buffer.from(
      JSON.stringify({ v: 1, u: "user_owner", exp: NOW + 1e9, n: "x" }),
    ).toString("base64url");
    expect(verifyPreviewToken(`${forged}.${mac}`, NOW, key)).toBeNull();
  });

  it.each([undefined, null, 1, "", "a.b", "a".repeat(600), "x.".padEnd(46, "A"), {}])(
    "refuses junk without throwing (%j)",
    (junk) => {
      expect(verifyPreviewToken(junk, NOW, key)).toBeNull();
    },
  );

  it("the key is a subkey of COOKIE_SECRET, distinct from it, and never a fallback outside tests", () => {
    expect(key.equals(previewKey({ COOKIE_SECRET: "unit-secret" }))).toBe(true);
    expect(key.toString("utf8")).not.toContain("unit-secret");
    for (const NODE_ENV of ["production", "development", undefined]) {
      expect(() => previewKey({ NODE_ENV })).toThrow(PreviewKeyMissingError);
    }
    expect(() => previewKey({ NODE_ENV: "test" })).not.toThrow();
  });

  it("link and session tokens have their own keys: one never passes for the other", () => {
    const env = { COOKIE_SECRET: "unit-secret", NODE_ENV: "production" };
    const linkKey = previewKey(env, "link");
    expect(linkKey.equals(previewKey(env, "session"))).toBe(false);
    expect(previewKey(env).equals(previewKey(env, "session"))).toBe(true);
    const link = signPreviewToken("user_1", NOW, PREVIEW_LINK_TTL_MS, linkKey).token;
    expect(verifyPreviewToken(link, NOW, linkKey)).not.toBeNull();
    expect(verifyPreviewToken(link, NOW, key)).toBeNull();
    const session = signPreviewToken("user_1", NOW, undefined, key).token;
    expect(verifyPreviewToken(session, NOW, linkKey)).toBeNull();
  });

  it("a link lasts 60 seconds", () => {
    const linkKey = previewKey({ COOKIE_SECRET: "unit-secret" }, "link");
    expect(PREVIEW_LINK_TTL_MS).toBe(60_000);
    const { token } = signPreviewToken("u", NOW, PREVIEW_LINK_TTL_MS, linkKey);
    expect(verifyPreviewToken(token, NOW + 59_999, linkKey)).not.toBeNull();
    expect(verifyPreviewToken(token, NOW + 60_000, linkKey)).toBeNull();
  });

  it("two tokens for the same user and time differ (nonce)", () => {
    expect(signPreviewToken("u", NOW, undefined, key).token).not.toBe(
      signPreviewToken("u", NOW, undefined, key).token,
    );
  });

  it("start link: the storefront's /api/theme-preview with the token; null without STOREFRONT_URL", () => {
    expect(previewStartUrl("https://shop.example.test/", "a.b")).toBe(
      "https://shop.example.test/api/theme-preview?token=a.b",
    );
    expect(previewStartUrl(undefined, "a.b")).toBeNull();
    expect(previewStartUrl("not a url", "a.b")).toBeNull();
  });
});
