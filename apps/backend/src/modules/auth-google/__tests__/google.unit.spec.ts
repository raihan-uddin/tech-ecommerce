import type { AuthIdentityProviderService } from "@medusajs/framework/types";
import GoogleAuthService, { profileFromClaims } from "../service";

// Google sign-in (#920): our rules on top of Medusa's provider. Medusa's own code (token
// exchange, ID-token signature, state) is mocked here; its behaviour is Medusa's to test.

const Base = Object.getPrototypeOf(GoogleAuthService.prototype) as {
  authenticate: jest.Mock | ((...a: unknown[]) => unknown);
  validateCallback: jest.Mock | ((...a: unknown[]) => unknown);
};

const options = { clientId: "id", clientSecret: "secret", callbackUrl: "https://shop.test/cb" };
const make = () =>
  new GoogleAuthService({ logger: console } as never, options as never) as GoogleAuthService;

const service = (): AuthIdentityProviderService =>
  ({
    update: jest.fn(async (entity_id: string, data: { user_metadata: unknown }) => ({
      id: "authid_1",
      provider_identities: [{ provider: "google", entity_id, user_metadata: data.user_metadata }],
    })),
  }) as unknown as AuthIdentityProviderService;

const claims = {
  sub: "1234567890",
  email: "Rahim@Example.test",
  email_verified: true,
  given_name: "Rahim",
  family_name: "Uddin",
  name: "Rahim Uddin",
};

describe("profileFromClaims", () => {
  it("keeps a verified email (lower case) and the names", () => {
    expect(profileFromClaims(claims)).toEqual({
      email: "rahim@example.test",
      email_verified: true,
      given_name: "Rahim",
      family_name: "Uddin",
      name: "Rahim Uddin",
    });
  });

  it.each([
    ["unverified", { ...claims, email_verified: false }],
    ["verified as a string", { ...claims, email_verified: "true" }],
    ["no verified flag", { ...claims, email_verified: undefined }],
    ["no email", { ...claims, email: "" }],
  ])("refuses %s", (_, c) => {
    expect(profileFromClaims(c)).toBeNull();
  });
});

describe("GoogleAuthService", () => {
  afterEach(() => jest.restoreAllMocks());

  it("ignores a callback_url sent in the request", async () => {
    const spy = jest
      .spyOn(Base, "authenticate" as never)
      .mockResolvedValue({ success: true, location: "https://accounts.google.com/x" } as never);
    await make().authenticate(
      { body: { callback_url: "https://evil.test/cb", x: "1" } },
      service(),
    );
    expect((spy.mock.calls[0] as unknown[])[0]).toEqual({ body: { x: "1" } });
  });

  it("a verified sign-in stores the checked profile and returns no Google tokens", async () => {
    jest.spyOn(Base, "validateCallback" as never).mockResolvedValue({
      success: true,
      authIdentity: { id: "authid_1" },
      providerData: { token: { access_token: "secret-token" }, claims },
    } as never);
    const svc = service();
    const res = await make().validateCallback({ query: { code: "c", state: "s" } }, svc);
    expect(svc.update).toHaveBeenCalledWith("1234567890", {
      user_metadata: profileFromClaims(claims),
    });
    expect(res.success).toBe(true);
    expect(JSON.stringify(res)).not.toContain("secret-token");
  });

  it("an unverified email is refused, and nothing is stored", async () => {
    jest.spyOn(Base, "validateCallback" as never).mockResolvedValue({
      success: true,
      authIdentity: { id: "authid_1" },
      providerData: { claims: { ...claims, email_verified: false } },
    } as never);
    const svc = service();
    const res = await make().validateCallback({ query: { code: "c", state: "s" } }, svc);
    expect(res).toEqual({ success: false, error: "Google email not verified" });
    expect(svc.update).not.toHaveBeenCalled();
  });

  it("passes on Medusa's own failure (bad state, bad token)", async () => {
    jest.spyOn(Base, "validateCallback" as never).mockResolvedValue({
      success: false,
      error: "No state provided, or session expired",
    } as never);
    const res = await make().validateCallback({ query: { code: "c" } }, service());
    expect(res).toEqual({ success: false, error: "No state provided, or session expired" });
  });
});
