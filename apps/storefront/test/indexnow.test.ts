import { describe, expect, it } from "vitest";
import { indexNowKeyFile } from "../src/lib/indexnow.ts";

describe("IndexNow key file (issue 523)", () => {
  const key = "indexnow-test-key";

  it("answers /<key>.txt with the key", () => {
    expect(indexNowKeyFile(`/${key}.txt`, key)).toBe(key);
  });

  it("is off without a key, with an invalid key, or for another path", () => {
    expect(indexNowKeyFile(`/${key}.txt`, undefined)).toBeNull();
    expect(indexNowKeyFile(`/${key}.txt`, "")).toBeNull();
    expect(indexNowKeyFile("/short.txt", "short")).toBeNull();
    expect(indexNowKeyFile("/robots.txt", key)).toBeNull();
    expect(indexNowKeyFile(`/bn/${key}.txt`, key)).toBeNull();
  });
});
