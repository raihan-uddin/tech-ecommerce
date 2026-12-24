import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { checkActionKey } from "../src/lib/action-key.ts";

describe("checkActionKey", () => {
  it("takes no key, and base64 of 16, 24 or 32 bytes", () => {
    for (const key of [
      undefined,
      "",
      ...[16, 24, 32].map((n) => randomBytes(n).toString("base64")),
    ])
      expect(() => checkActionKey(key)).not.toThrow();
  });

  it("stops the build on another length or on text that is not base64, without showing it", () => {
    const wrong = [
      randomBytes(31).toString("base64"),
      randomBytes(32).toString("hex"),
      `${randomBytes(32).toString("base64")}\n`,
      "not a key",
    ];
    for (const key of wrong) {
      expect(() => checkActionKey(key)).toThrow(/openssl rand -base64 32/);
      try {
        checkActionKey(key);
      } catch (err) {
        expect(String(err)).not.toContain(key);
      }
    }
  });
});
