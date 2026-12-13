import { createHmac } from "node:crypto";
import type { AuthIdentityProviderService } from "@medusajs/framework/types";
import { MedusaError } from "@medusajs/framework/utils";
import FacebookAuthService, {
  appSecretProof,
  GRAPH_VERSION,
  parseSignedRequest,
  profileFromGraph,
} from "../service";

// Facebook Login provider (#920). Facebook is mocked (recorded answer shapes from the Graph API
// docs); nothing leaves the test.

const options = {
  appId: "1234567890",
  appSecret: "app-secret",
  callbackUrl: "https://shop.test/account/facebook/callback",
};
const make = () => new FacebookAuthService({}, options);

function service(existing = false) {
  const states = new Map<string, unknown>();
  return {
    states,
    setState: jest.fn(async (k: string, v: unknown) => void states.set(k, v)),
    getState: jest.fn(async (k: string) => {
      const v = states.get(k);
      states.delete(k);
      return v ?? null;
    }),
    retrieve: jest.fn(async () => {
      if (!existing) throw new MedusaError(MedusaError.Types.NOT_FOUND, "nope");
      return { id: "authid_1" };
    }),
    update: jest.fn(async (_id: string, d: unknown) => ({ id: "authid_1", updated: d })),
    create: jest.fn(async (d: unknown) => ({ id: "authid_2", created: d })),
  } as unknown as AuthIdentityProviderService & { states: Map<string, unknown> };
}

const sign = (payload: object, secret = "app-secret") => {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${createHmac("sha256", secret).update(body).digest("base64url")}.${body}`;
};

describe("profileFromGraph", () => {
  it("an email from Facebook is a confirmed one", () => {
    expect(
      profileFromGraph({ id: "1", email: "Karim@Example.test", first_name: "Karim", name: "K A" }),
    ).toEqual({
      email: "karim@example.test",
      email_verified: true,
      given_name: "Karim",
      name: "K A",
    });
  });
  it("no email: name only", () => {
    expect(profileFromGraph({ id: "1", first_name: "Karim" })).toEqual({ given_name: "Karim" });
  });
});

describe("parseSignedRequest", () => {
  it("accepts Meta's signature", () => {
    expect(
      parseSignedRequest(sign({ algorithm: "HMAC-SHA256", user_id: "42" }), "app-secret"),
    ).toEqual({
      user_id: "42",
    });
  });
  it.each([
    ["another secret", sign({ algorithm: "HMAC-SHA256", user_id: "42" }, "other")],
    ["another algorithm", sign({ algorithm: "none", user_id: "42" })],
    ["no user id", sign({ algorithm: "HMAC-SHA256" })],
    ["garbage", "abc"],
    ["three parts", `${sign({ algorithm: "HMAC-SHA256", user_id: "42" })}.x`],
  ])("refuses %s", (_, v) => {
    expect(parseSignedRequest(v, "app-secret")).toBeNull();
  });
});

describe("FacebookAuthService", () => {
  afterEach(() => jest.restoreAllMocks());

  it("start: a one-time state and Facebook's dialog with our callback", async () => {
    const svc = service();
    const res = await make().authenticate({ body: { callback_url: "https://evil.test" } }, svc);
    const url = new URL(res.location!);
    expect(url.origin + url.pathname).toBe(
      `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`,
    );
    expect(url.searchParams.get("redirect_uri")).toBe(options.callbackUrl);
    const state = url.searchParams.get("state")!;
    expect(svc.states.get(state)).toEqual({ callback_url: options.callbackUrl });
  });

  function mockGraph(me: object, exchangeOk = true) {
    const calls: URL[] = [];
    jest.spyOn(global, "fetch").mockImplementation(async (input) => {
      const url = new URL(String(input));
      calls.push(url);
      if (url.pathname.endsWith("/oauth/access_token")) {
        return new Response(JSON.stringify(exchangeOk ? { access_token: "fb-token" } : {}), {
          status: exchangeOk ? 200 : 400,
        });
      }
      return new Response(JSON.stringify(me), { status: 200 });
    });
    return calls;
  }

  it("callback: exchanges the code, reads /me with appsecret_proof, stores the profile only", async () => {
    const svc = service();
    await svc.setState("s1", { callback_url: options.callbackUrl });
    const calls = mockGraph({ id: "42", email: "k@example.test", first_name: "Karim" });
    const res = await make().validateCallback({ query: { code: "c", state: "s1" } }, svc);
    expect(res.success).toBe(true);
    expect(calls[0]!.searchParams.get("redirect_uri")).toBe(options.callbackUrl);
    expect(calls[1]!.searchParams.get("appsecret_proof")).toBe(
      appSecretProof("fb-token", "app-secret"),
    );
    expect(svc.create).toHaveBeenCalledWith({
      entity_id: "42",
      user_metadata: { email: "k@example.test", email_verified: true, given_name: "Karim" },
    });
    expect(JSON.stringify(res)).not.toContain("fb-token");
    // The state works once.
    expect(
      (await make().validateCallback({ query: { code: "c", state: "s1" } }, svc)).success,
    ).toBe(false);
  });

  it("a returning person: the profile is refreshed", async () => {
    const svc = service(true);
    await svc.setState("s1", {});
    mockGraph({ id: "42", first_name: "Karim" });
    await make().validateCallback({ query: { code: "c", state: "s1" } }, svc);
    expect(svc.update).toHaveBeenCalledWith("42", { user_metadata: { given_name: "Karim" } });
  });

  it.each([
    ["no state", { code: "c" }],
    ["unknown state", { code: "c", state: "nope" }],
    ["no code", { state: "s1" }],
    ["refused at Facebook", { error: "access_denied", state: "s1" }],
  ])("%s: refused, Facebook is not called", async (_, query) => {
    const svc = service();
    await svc.setState("s1", {});
    const calls = mockGraph({ id: "42" });
    expect((await make().validateCallback({ query }, svc)).success).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("a refused code exchange fails", async () => {
    const svc = service();
    await svc.setState("s1", {});
    mockGraph({ id: "42" }, false);
    expect(
      (await make().validateCallback({ query: { code: "c", state: "s1" } }, svc)).success,
    ).toBe(false);
  });
});
