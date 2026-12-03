import crypto from "node:crypto";
import {
  decryptJson,
  decryptSecret,
  encryptJson,
  encryptSecret,
  keyVersionOf,
} from "../encryption";

const k = () => crypto.randomBytes(32).toString("base64");
const FAKE = "test-api-key-0000000000000000-ABCD"; // obviously fake, no provider prefix

describe("settings encryption (#432)", () => {
  const env = { NODE_ENV: "production", SETTINGS_ENCRYPTION_KEY: k() };

  it("round-trips and never contains the plain text", () => {
    const blob = encryptSecret(FAKE, { env });
    expect(blob).toMatch(/^enc:v1:/);
    expect(blob).not.toContain("0000000000000000");
    expect(decryptSecret(blob, { env })).toBe(FAKE);
    expect(decryptJson(encryptJson({ a: 1 }, { env }), { env })).toEqual({ a: 1 });
  });

  it("uses a fresh IV each time", () => {
    expect(encryptSecret("same", { env })).not.toBe(encryptSecret("same", { env }));
  });

  it("rejects a tampered value or the wrong key", () => {
    const blob = encryptSecret("secret", { env });
    const parts = blob.split(":");
    parts[4] = Buffer.from("XXXXXX").toString("base64url");
    expect(() => decryptSecret(parts.join(":"), { env })).toThrow();
    expect(() => decryptSecret(blob, { env: { ...env, SETTINGS_ENCRYPTION_KEY: k() } })).toThrow();
    expect(() => decryptSecret("plain text", { env })).toThrow("Not an encrypted value");
  });

  it("binds a value to its place: a copied envelope does not decrypt elsewhere", () => {
    const blob = encryptSecret("secret", { env, aad: "email.api_key" });
    expect(decryptSecret(blob, { env, aad: "email.api_key" })).toBe("secret");
    expect(() => decryptSecret(blob, { env, aad: "bkash.api_key" })).toThrow();
    expect(() => decryptSecret(blob, { env, aad: "email.app_secret" })).toThrow();
    expect(() => decryptSecret(blob, { env })).toThrow();
  });

  it("rotates: old values decrypt with the versioned key, new ones use the current key", () => {
    const old = encryptSecret("secret", { env });
    const rotated = {
      NODE_ENV: "production",
      SETTINGS_ENCRYPTION_KEY: k(),
      SETTINGS_ENCRYPTION_KEY_VERSION: "2",
      SETTINGS_ENCRYPTION_KEY_V1: env.SETTINGS_ENCRYPTION_KEY,
    };
    expect(decryptSecret(old, { env: rotated })).toBe("secret");
    expect(keyVersionOf(encryptSecret("secret", { env: rotated }))).toBe(2);
    expect(() =>
      decryptSecret(old, { env: { ...rotated, SETTINGS_ENCRYPTION_KEY_V1: undefined } }),
    ).toThrow("SETTINGS_ENCRYPTION_KEY_V1");
  });

  it("fails closed outside development and test without a key", () => {
    expect(() => encryptSecret("x", { env: { NODE_ENV: "production" } })).toThrow("not set");
    expect(() => encryptSecret("x", { env: {} })).toThrow("not set");
    const test = { NODE_ENV: "test" };
    expect(decryptSecret(encryptSecret("x", { env: test }), { env: test })).toBe("x");
  });

  it("accepts a hex key (openssl rand -hex 32)", () => {
    const hex = {
      NODE_ENV: "production",
      SETTINGS_ENCRYPTION_KEY: crypto.randomBytes(32).toString("hex"),
    };
    expect(decryptSecret(encryptSecret("x", { env: hex }), { env: hex })).toBe("x");
  });

  it("rejects a key that is not 32 bytes", () => {
    expect(() => encryptSecret("x", { env: { SETTINGS_ENCRYPTION_KEY: "c2hvcnQ=" } })).toThrow(
      "32 bytes",
    );
  });
});
