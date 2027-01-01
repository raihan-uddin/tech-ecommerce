import type {
  AuthenticationInput,
  AuthenticationResponse,
  AuthIdentityDTO,
  AuthIdentityProviderService,
  ProviderIdentityDTO,
} from "@medusajs/framework/types";
import { randomBytes, scrypt, type ScryptOptions, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { AbstractAuthModuleProvider, MedusaError } from "@medusajs/framework/utils";
import { normalizeBdMobile } from "../../lib/bd-mobile";
import {
  isStrongPassword,
  PHONE_TAKEN,
  PHONEPASS,
  RESET_UNFINISHED,
  WRONG_CREDENTIALS,
} from "./policy";
import { credentialsTime } from "../../lib/session-revocation";

// Node's own scrypt: the ESM-only scrypt-kdf (used by emailpass) cannot be loaded from our
// CommonJS build or under Jest.
const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: ScryptOptions,
) => Promise<Buffer>;

/** Same cost as Medusa's emailpass provider (N = 2^15, r = 8, p = 1). */
const HASH = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const SALT_BYTES = 16;
const KEY_BYTES = 64;

let dummyHash: Promise<string> | undefined;

/** "scrypt$<salt base64>$<key base64>"; the cost is the fixed HASH above. */
export async function hashPhonepassPassword(password: string) {
  const salt = randomBytes(SALT_BYTES);
  const key = await scryptAsync(password, salt, KEY_BYTES, HASH);
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}

/**
 * Customer login with a Bangladesh mobile number and a password (#213).
 *
 * The provider identity's `entity_id` is the normalised number "01XXXXXXXXX". Core's unique
 * index on provider_identity (entity_id, provider) makes it one login per number. Login by
 * email is resolved to the number before this provider runs (src/lib/phonepass.ts); here an
 * identifier that is not a BD mobile number simply fails.
 */
class PhonePassAuthService extends AbstractAuthModuleProvider {
  static identifier = PHONEPASS;
  static DISPLAY_NAME = "Phone and password";

  /** "scrypt$<salt base64>$<key base64>"; the cost is the fixed HASH above. */
  hashPassword(password: string) {
    return hashPhonepassPassword(password);
  }

  private async verify(password: string, hash: unknown) {
    if (typeof hash !== "string") return false;
    const [scheme, salt, key] = hash.split("$");
    const expected = Buffer.from(key ?? "", "base64");
    if (scheme !== "scrypt" || !salt || expected.length !== KEY_BYTES) return false;
    const actual = await scryptAsync(password, Buffer.from(salt, "base64"), KEY_BYTES, HASH);
    return timingSafeEqual(actual, expected);
  }

  private identity(a: AuthIdentityDTO) {
    return a.provider_identities?.find((p) => p.provider === PHONEPASS);
  }

  /** Strips the hash before an identity leaves the provider. */
  private sanitize(a: AuthIdentityDTO): AuthIdentityDTO {
    const copy = JSON.parse(JSON.stringify(a)) as AuthIdentityDTO;
    delete this.identity(copy)?.provider_metadata?.password;
    return copy;
  }

  private async find(phone: string, svc: AuthIdentityProviderService) {
    try {
      return await svc.retrieve({ entity_id: phone });
    } catch (e) {
      if ((e as MedusaError).type === MedusaError.Types.NOT_FOUND) return null;
      throw e;
    }
  }

  async authenticate(
    data: AuthenticationInput,
    svc: AuthIdentityProviderService,
  ): Promise<AuthenticationResponse> {
    const { identifier, password } = (data.body ?? {}) as Record<string, unknown>;
    const phone = typeof identifier === "string" ? normalizeBdMobile(identifier) : null;
    const found = phone && typeof password === "string" ? await this.find(phone, svc) : null;
    if (!found) {
      // Same scrypt work as a real check, so the response time does not reveal unknown numbers.
      dummyHash ??= this.hashPassword("timing-equaliser-0");
      await this.verify(typeof password === "string" ? password : "", await dummyHash);
      return { success: false, error: WRONG_CREDENTIALS };
    }
    if (await this.verify(password as string, this.identity(found)?.provider_metadata?.password)) {
      return { success: true, authIdentity: this.sanitize(found) };
    }
    return { success: false, error: WRONG_CREDENTIALS };
  }

  async register(
    data: AuthenticationInput,
    svc: AuthIdentityProviderService,
  ): Promise<AuthenticationResponse> {
    const { phone: raw, password } = (data.body ?? {}) as Record<string, unknown>;
    const phone = typeof raw === "string" ? normalizeBdMobile(raw) : null;
    if (!phone || !isStrongPassword(password)) {
      return { success: false, error: "invalid_data" };
    }
    const found = await this.find(phone, svc);
    if (found) {
      // Registered but the customer was never created (POST /store/customers failed): the same
      // number and password may finish it, like emailpass. Anything else: the number is taken.
      const pending = !found.app_metadata?.customer_id;
      if (
        pending &&
        (await this.verify(password, this.identity(found)?.provider_metadata?.password))
      ) {
        return { success: true, authIdentity: this.sanitize(found) };
      }
      return { success: false, error: PHONE_TAKEN };
    }
    try {
      const created = await svc.create({
        entity_id: phone,
        provider_metadata: { password: await this.hashPassword(password) },
      });
      return { success: true, authIdentity: this.sanitize(created) };
    } catch (e) {
      // Lost a race with a parallel registration: the unique index refused the second row.
      if (await this.find(phone, svc)) return { success: false, error: PHONE_TAKEN };
      throw e;
    }
  }

  /** Password change after a reset (core POST /auth/customer/phonepass/update). */
  async update(
    data: Record<string, unknown>,
    svc: AuthIdentityProviderService,
  ): Promise<AuthenticationResponse> {
    const { entity_id, password } = data;
    if (typeof entity_id !== "string" || !isStrongPassword(password)) {
      return { success: false, error: "invalid_data" };
    }
    const found = await this.find(entity_id, svc);
    if (!found) return { success: false, error: "invalid_data" };
    const updated = await svc.update(entity_id, {
      provider_metadata: {
        ...this.identity(found)?.provider_metadata,
        password: await this.hashPassword(password),
        password_updated_at: new Date().toISOString(),
        [RESET_UNFINISHED]: true,
      },
    });
    return { success: true, authIdentity: this.sanitize(updated) };
  }

  /**
   * Tokens issued before the last password change, or before the customer was signed out
   * everywhere (issue 789), stop working (as emailpass).
   */
  getCredentialsUpdatedAt(pi: ProviderIdentityDTO): Date | null {
    const at = credentialsTime(pi.provider_metadata);
    return at === null ? null : new Date(at);
  }
}

export default PhonePassAuthService;
