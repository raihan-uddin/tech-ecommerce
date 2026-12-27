import { readFileSync } from "node:fs";
import path from "node:path";
import { maskRequestLog, requestLogger } from "../request-log";

type Tokens = Record<"url" | "referrer", (req: object, res: object) => string | undefined>;

describe("request log", () => {
  const tokens = requestLogger() as unknown as Tokens;
  const req = {
    originalUrl: `/store/builder/cctv/share/${"C".repeat(22)}?locale=bn`,
    url: "/",
    headers: { referer: "https://admin.test/app/invite?token=test-value" },
  };

  beforeAll(() => maskRequestLog());

  it("writes the address and the referrer without their private parts", () => {
    expect(tokens.url(req, {})).toBe("/store/builder/cctv/share/…?…");
    expect(tokens.referrer(req, {})).toBe("https://admin.test/app/invite?…");
    expect(req.originalUrl).toContain("?locale=bn"); // what guards and routes read
    expect(tokens.referrer({ url: "/", headers: {} }, {})).toBeUndefined();
  });

  it("Medusa still writes its request log with these two", () => {
    const loader = readFileSync(
      path.join(path.dirname(require.resolve("@medusajs/framework/http")), "express-loader.js"),
      "utf8",
    );
    expect(loader).toContain('require("morgan")');
    expect(loader).toContain("redactUrlForLog(tokens.url(req, res))");
    expect(loader).toContain("redactUrlForLog(tokens.referrer(req, res))");
    expect(loader).not.toMatch(/morgan_1\.default\.token\(/);
  });
});
