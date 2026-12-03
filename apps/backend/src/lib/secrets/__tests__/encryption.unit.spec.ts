import crypto from "node:crypto";
import {
  decryptJson,
  decryptSecret,
  encryptJson,
  encryptSecret,
  keyVersionOf,
} from "../encryption";

const k = () => crypto.randomBytes(32).toString("base64");

describe("settings encryption (#432)", () => {
  const env = { NODE_ENV: "production", SETTINGS_ENCRYPTION_KEY: k() };

  it("round-trips and never contains the plain text", () => {
    const blob = encryptSecret("xkeysib-very-secret-1234", env);
    expect(blob).toMatch(/^enc:v1:/);
    expect(blob).not.toContain("very-secret");
    expect(decryptSecret(blob, env)).toBe("xkeysib-very-secret-1234");
    expect(decryptJson(encryptJson({ api_key: "a" }, env), env)).toEqual({ api_key: "a" });
  });

  it("uses a fresh IV each time", () => {
    expect(encryptSecret("same", env)).not.toBe(encryptSecret("same", env));
  });

  it("rejects a tampered value or the wrong key", () => {
    const blob = encryptSecret("secret", env);
    const parts = blob.split(":");
    parts[4] = Buffer.from("XXXXXX").toString("base64url");
    expect(() => decryptSecret(parts.join(":"), env)).toThrow();
    expect(() => decryptSecret(blob, { ...env, SETTINGS_ENCRYPTION_KEY: k() })).toThrow();
    expect(() => decryptSecret("plain text", env)).toThrow("Not an encrypted value");
  });

  it("rotates: old values decrypt with the versioned key, new ones use the current key", () => {
    const old = encryptSecret("secret", env);
    const rotated = {
      NODE_ENV: "production",
      SETTINGS_ENCRYPTION_KEY: k(),
      SETTINGS_ENCRYPTION_KEY_VERSION: "2",
      SETTINGS_ENCRYPTION_KEY_V1: env.SETTINGS_ENCRYPTION_KEY,
    };
    expect(decryptSecret(old, rotated)).toBe("secret");
    const fresh = encryptSecret("secret", rotated);
    expect(keyVersionOf(fresh)).toBe(2);
    expect(() => decryptSecret(old, { ...rotated, SETTINGS_ENCRYPTION_KEY_V1: undefined })).toThrow(
      "SETTINGS_ENCRYPTION_KEY_V1",
    );
  });

  it("fails closed outside development and test without a key", () => {
    expect(() => encryptSecret("x", { NODE_ENV: "production" })).toThrow("not set");
    expect(() => encryptSecret("x", {})).toThrow("not set");
    expect(decryptSecret(encryptSecret("x", { NODE_ENV: "test" }), { NODE_ENV: "test" })).toBe("x");
  });

  it("accepts a hex key (openssl rand -hex 32)", () => {
    const hex = {
      NODE_ENV: "production",
      SETTINGS_ENCRYPTION_KEY: crypto.randomBytes(32).toString("hex"),
    };
    expect(decryptSecret(encryptSecret("x", hex), hex)).toBe("x");
  });

  it("rejects a key that is not 32 bytes", () => {
    expect(() => encryptSecret("x", { SETTINGS_ENCRYPTION_KEY: "c2hvcnQ=" })).toThrow("32 bytes");
  });
});
