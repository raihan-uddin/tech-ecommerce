import type {
  AuthenticationInput,
  AuthenticationResponse,
  AuthIdentityDTO,
  AuthIdentityProviderService,
  ProviderIdentityDTO,
} from "@medusajs/framework/types";
import { AbstractAuthModuleProvider, MedusaError } from "@medusajs/framework/utils";
import { normalizeBdMobile } from "../../lib/bd-mobile";
import { isStrongPassword, PHONE_TAKEN, PHONEPASS, WRONG_CREDENTIALS } from "./policy";

type Scrypt = {
  kdf(password: string, params: { logN: number; r: number; p: number }): Promise<Uint8Array>;
  verify(key: Uint8Array, password: string): Promise<boolean>;
};
let scrypt: Scrypt | undefined;
// scrypt-kdf is ESM-only; Jest with --experimental-vm-modules refuses require() of ESM (as emailpass).
async function loadScrypt(): Promise<Scrypt> {
  scrypt ??= ((await import("scrypt-kdf")) as unknown as { default: Scrypt }).default;
  return scrypt;
}

/** Same parameters as Medusa's emailpass provider. */
const HASH = { logN: 15, r: 8, p: 1 };

let dummyHash: Promise<string> | undefined;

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

  async hashPassword(password: string) {
    const kdf = await (await loadScrypt()).kdf(password, HASH);
    return Buffer.from(kdf).toString("base64");
  }

  private async verify(password: string, hash: unknown) {
    if (typeof hash !== "string") return false;
    return (await loadScrypt()).verify(Buffer.from(hash, "base64"), password);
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
      },
    });
    return { success: true, authIdentity: this.sanitize(updated) };
  }

  /** Tokens issued before the last password change stop working (as emailpass). */
  getCredentialsUpdatedAt(pi: ProviderIdentityDTO): Date | null {
    const at = pi.provider_metadata?.password_updated_at;
    return typeof at === "string" ? new Date(at) : null;
  }
}

export default PhonePassAuthService;
