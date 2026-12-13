import { generateKeyPairSync, sign } from "node:crypto";
import { createServer } from "node:http";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createHandler } from "./server.mjs";
import {
  audiencesFrom,
  createKeyStore,
  issuerFrom,
  LEEWAY_SECONDS,
  verifyAccessJwt,
} from "./verify.mjs";

const ISSUER = "https://example-team.cloudflareaccess.com";
const AUD = "a".repeat(64);
const NOW = Date.UTC(2026, 11, 13, 12, 0, 0);
const SEC = Math.floor(NOW / 1000);

const pair = () => generateKeyPairSync("rsa", { modulusLength: 2048 });
const good = pair();
const other = pair();

const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
function token({ key = good.privateKey, kid = "k1", alg = "RS256", ...claims } = {}) {
  const head = b64({ alg, kid, typ: "JWT" });
  const body = b64({ iss: ISSUER, aud: [AUD], exp: SEC + 600, iat: SEC, ...claims });
  const sig = sign("RSA-SHA256", Buffer.from(`${head}.${body}`), key).toString("base64url");
  return `${head}.${body}.${sig}`;
}

function certs(keys = [{ kid: "k1", pub: good.publicKey }]) {
  let calls = 0;
  const fetchFn = async () => {
    calls++;
    return new Response(
      JSON.stringify({
        keys: keys.map(({ kid, pub }) => ({ ...pub.export({ format: "jwk" }), kid, alg: "RS256" })),
      }),
    );
  };
  return { fetchFn, calls: () => calls };
}

const opts = (getKey) => ({ issuer: ISSUER, audiences: [AUD], getKey, now: NOW });
const store = (fetchFn, extra = {}) =>
  createKeyStore({ issuer: ISSUER, fetchFn, clock: () => NOW, ...extra });

describe("Cloudflare Access JWT (issue 676)", () => {
  it("accepts a token Access signed for our team and application", async () => {
    const r = await verifyAccessJwt(token(), opts(store(certs().fetchFn)));
    assert.equal(r.ok, true);
  });

  it("refuses an expired token (beyond the leeway)", async () => {
    const r = await verifyAccessJwt(
      token({ exp: SEC - LEEWAY_SECONDS - 1 }),
      opts(store(certs().fetchFn)),
    );
    assert.deepEqual(r, { ok: false, reason: "expired" });
  });

  it("refuses a token for another Access application (wrong aud)", async () => {
    const r = await verifyAccessJwt(token({ aud: ["b".repeat(64)] }), opts(store(certs().fetchFn)));
    assert.deepEqual(r, { ok: false, reason: "audience" });
  });

  it("refuses a token from another team (wrong iss)", async () => {
    const r = await verifyAccessJwt(
      token({ iss: "https://evil.cloudflareaccess.com" }),
      opts(store(certs().fetchFn)),
    );
    assert.deepEqual(r, { ok: false, reason: "issuer" });
  });

  it("refuses a well-formed token with a forged signature", async () => {
    const r = await verifyAccessJwt(token({ key: other.privateKey }), opts(store(certs().fetchFn)));
    assert.deepEqual(r, { ok: false, reason: "signature" });
  });

  it("refuses a missing, malformed, unsigned or HS256 token", async () => {
    const getKey = store(certs().fetchFn);
    assert.equal((await verifyAccessJwt(undefined, opts(getKey))).reason, "no token");
    assert.equal((await verifyAccessJwt("a.b.c", opts(getKey))).reason, "malformed");
    assert.equal((await verifyAccessJwt("smoke.test.token", opts(getKey))).reason, "malformed");
    const none = `${b64({ alg: "none", kid: "k1" })}.${b64({ iss: ISSUER, aud: AUD })}.x`;
    assert.equal((await verifyAccessJwt(none, opts(getKey))).reason, "algorithm");
    assert.equal(
      (await verifyAccessJwt(token({ alg: "HS256" }), opts(getKey))).reason,
      "algorithm",
    );
  });

  it("refuses everything while not configured", async () => {
    const getKey = store(certs().fetchFn);
    const r = await verifyAccessJwt(token(), { ...opts(getKey), audiences: [] });
    assert.deepEqual(r, { ok: false, reason: "not configured" });
  });

  it("refetches once for a new key id (rotation), then refuses an unknown one", async () => {
    const rotated = certs([
      { kid: "k1", pub: good.publicKey },
      { kid: "k2", pub: other.publicKey },
    ]);
    let current = certs().fetchFn;
    const getKey = store((...a) => current(...a), { minRefreshMs: 0 });
    assert.equal((await verifyAccessJwt(token(), opts(getKey))).ok, true);
    current = rotated.fetchFn;
    const r = await verifyAccessJwt(token({ key: other.privateKey, kid: "k2" }), opts(getKey));
    assert.equal(r.ok, true);
    assert.equal(rotated.calls(), 1);
    const unknown = await verifyAccessJwt(token({ kid: "k9" }), opts(getKey));
    assert.deepEqual(unknown, { ok: false, reason: "unknown key" });
  });

  it("fails closed when the keys cannot be fetched", async () => {
    const getKey = store(async () => new Response("down", { status: 503 }));
    const r = await verifyAccessJwt(token(), opts(getKey));
    assert.deepEqual(r, { ok: false, reason: "unknown key" });
  });

  it("refuses a token that is not valid yet (nbf beyond the leeway), accepts one within it", async () => {
    const getKey = store(certs().fetchFn);
    const early = await verifyAccessJwt(token({ nbf: SEC + LEEWAY_SECONDS + 5 }), opts(getKey));
    assert.deepEqual(early, { ok: false, reason: "not yet valid" });
    const skew = await verifyAccessJwt(token({ nbf: SEC + LEEWAY_SECONDS - 5 }), opts(getKey));
    assert.equal(skew.ok, true);
  });

  it("accepts aud as a single string, refuses a foreign one", async () => {
    const getKey = store(certs().fetchFn);
    assert.equal((await verifyAccessJwt(token({ aud: AUD }), opts(getKey))).ok, true);
    const foreign = await verifyAccessJwt(token({ aud: "b".repeat(64) }), opts(getKey));
    assert.deepEqual(foreign, { ok: false, reason: "audience" });
  });

  it("keeps known keys through a short outage, refuses after 24 h without a fresh fetch", async () => {
    let now = NOW;
    let up = true;
    const good = certs().fetchFn;
    const getKey = createKeyStore({
      issuer: ISSUER,
      fetchFn: (...a) => (up ? good(...a) : Promise.resolve(new Response("", { status: 503 }))),
      clock: () => now,
    });
    const at = (ms) => ({ ...opts(getKey), now: ms });
    const fresh = (ms) => token({ exp: Math.floor(ms / 1000) + 600, iat: Math.floor(ms / 1000) });
    assert.equal((await verifyAccessJwt(fresh(now), at(now))).ok, true);
    up = false;
    now = NOW + 2 * 60 * 60 * 1000; // 2 h: past the 1 h cache, refetch fails, known key still used
    assert.equal((await verifyAccessJwt(fresh(now), at(now))).ok, true);
    now = NOW + 24 * 60 * 60 * 1000 + 1000; // just over 24 h since the last good fetch
    assert.deepEqual(await verifyAccessJwt(fresh(now), at(now)), {
      ok: false,
      reason: "unknown key",
    });
  });

  it("reads the env: team name or host, AUD tags", () => {
    assert.equal(issuerFrom("example-team"), ISSUER);
    assert.equal(issuerFrom("https://example-team.cloudflareaccess.com/"), ISSUER);
    assert.equal(issuerFrom("evil.example.com"), null);
    assert.equal(issuerFrom(""), null);
    assert.deepEqual(audiencesFrom(` ${AUD}, short ,${"c".repeat(64)}`), [AUD, "c".repeat(64)]);
  });
});

describe("forward_auth endpoint", () => {
  async function serve() {
    const handler = createHandler({
      issuer: ISSUER,
      audiences: [AUD],
      getKey: store(certs().fetchFn),
    });
    const server = createServer(handler);
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${server.address().port}`;
    return { base, close: () => new Promise((r) => server.close(r)) };
  }

  it("answers 204 for a valid token, 403 otherwise, and has a health check", async () => {
    // The real clock: tokens are minted for now.
    const { base, close } = await serve();
    try {
      const now = Math.floor(Date.now() / 1000);
      const valid = token({ exp: now + 600, iat: now });
      const ok = await fetch(`${base}/verify`, { headers: { "cf-access-jwt-assertion": valid } });
      assert.equal(ok.status, 204);
      const forged = token({ key: other.privateKey, exp: now + 600 });
      const bad = await fetch(`${base}/verify`, { headers: { "cf-access-jwt-assertion": forged } });
      assert.equal(bad.status, 403);
      assert.equal((await fetch(`${base}/verify`)).status, 403);
      assert.equal((await fetch(`${base}/health`)).status, 200);
      assert.equal((await fetch(`${base}/other`)).status, 404);
    } finally {
      await close();
    }
  });
});
