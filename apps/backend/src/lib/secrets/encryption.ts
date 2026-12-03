import crypto from "node:crypto";

/**
 * The one encryption helper for secrets stored in the database (integration keys #432; also for
 * `shop_settings` if it ever holds a secret). AES-256-GCM, key from the server env file.
 *
 * Envelope: `enc:v<version>:<iv>:<tag>:<ciphertext>` (base64url). The version names the key that
 * encrypted the value, so the key can be rotated:
 * - `SETTINGS_ENCRYPTION_KEY`          current key: 32 bytes, hex (`openssl rand -hex 32`) or base64
 * - `SETTINGS_ENCRYPTION_KEY_VERSION`  its version number (default 1)
 * - `SETTINGS_ENCRYPTION_KEY_V<n>`     older keys, kept only until every value is re-encrypted
 *
 * `aad` binds a value to where it is stored (GCM additional data, e.g. `email.api_key`): an
 * envelope copied to another row or field does not decrypt. Pass the same `aad` to decrypt.
 *
 * New values are always encrypted with the current key. In development and test only, a fixed
 * local key is used when none is set; any other NODE_ENV without the key fails closed.
 */

const PREFIX = "enc";

type Env = Record<string, string | undefined>;
export type CryptoOptions = { aad?: string; env?: Env };

function decodeKey(raw: string, name: string): Buffer {
  // 64 hex characters (`openssl rand -hex 32`, the server env file convention) or base64.
  const key = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error(`${name} must be 32 bytes, hex or base64`);
  return key;
}

function currentVersion(env: Env): number {
  const v = Number(env.SETTINGS_ENCRYPTION_KEY_VERSION ?? 1);
  if (!Number.isInteger(v) || v < 1) throw new Error("SETTINGS_ENCRYPTION_KEY_VERSION must be ≥ 1");
  return v;
}

function keyFor(version: number, env: Env): Buffer {
  if (version === currentVersion(env)) {
    if (env.SETTINGS_ENCRYPTION_KEY) {
      return decodeKey(env.SETTINGS_ENCRYPTION_KEY, "SETTINGS_ENCRYPTION_KEY");
    }
    if (env.NODE_ENV === "development" || env.NODE_ENV === "test") {
      return crypto.createHash("sha256").update("technova-local-dev-only").digest();
    }
    throw new Error(`SETTINGS_ENCRYPTION_KEY is not set (NODE_ENV=${env.NODE_ENV ?? "unset"})`);
  }
  const name = `SETTINGS_ENCRYPTION_KEY_V${version}`;
  const raw = env[name];
  if (!raw) throw new Error(`${name} is needed to decrypt a value encrypted with key v${version}`);
  return decodeKey(raw, name);
}

export function encryptSecret(plain: string, { aad, env = process.env }: CryptoOptions = {}) {
  const version = currentVersion(env);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", keyFor(version, env), iv);
  if (aad) cipher.setAAD(Buffer.from(aad, "utf8"));
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [PREFIX, `v${version}`, iv, tag, ct]
    .map((p) => (Buffer.isBuffer(p) ? p.toString("base64url") : p))
    .join(":");
}

/** Throws when the value was tampered with, its `aad` differs, or its key is unknown. */
export function decryptSecret(envelope: string, { aad, env = process.env }: CryptoOptions = {}) {
  const parts = envelope.split(":");
  const m = /^v(\d+)$/.exec(parts[1] ?? "");
  if (parts.length !== 5 || parts[0] !== PREFIX || !m) throw new Error("Not an encrypted value");
  const [iv, tag, ct] = parts.slice(2).map((p) => Buffer.from(p, "base64url")) as [
    Buffer,
    Buffer,
    Buffer,
  ];
  const decipher = crypto.createDecipheriv("aes-256-gcm", keyFor(Number(m[1]), env), iv);
  if (aad) decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
}

/** The key version a stored value was encrypted with (to find values still on an old key). */
export function keyVersionOf(envelope: string): number | null {
  const m = /^enc:v(\d+):/.exec(envelope);
  return m ? Number(m[1]) : null;
}

export const encryptJson = (value: unknown, opts?: CryptoOptions) =>
  encryptSecret(JSON.stringify(value), opts);
export const decryptJson = <T>(envelope: string, opts?: CryptoOptions) =>
  JSON.parse(decryptSecret(envelope, opts)) as T;
