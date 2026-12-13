// HTTP side of the Cloudflare Access check (issue 676), for Caddy's forward_auth on the admin.
// and cms. hosts: GET /verify with the original request's headers → 204 when the
// Cf-Access-Jwt-Assertion token is valid, 403 otherwise. Caddy passes the request on only after
// a 2xx; if this service is down Caddy answers 502, so the admin is closed, never open.
// Internal only: listens on the Docker network, no published port, never routed by Caddy.
//
// Env: CF_ACCESS_TEAM_DOMAIN (the Zero Trust team name or <team>.cloudflareaccess.com) and
// CF_ACCESS_AUD (the Application Audience tag of each Access application that guards admin. and
// cms., comma separated). Unset or malformed = every request refused.

import { createServer } from "node:http";
import { audiencesFrom, createKeyStore, issuerFrom, verifyAccessJwt } from "./verify.mjs";

const log = (msg) => console.log(`[access-verify] ${msg}`);

export function createHandler({ issuer, audiences, getKey }) {
  return async (req, res) => {
    const path = (req.url ?? "").split("?")[0];
    if (req.method === "GET" && path === "/health") {
      res.writeHead(200, { "content-type": "text/plain" }).end("ok");
      return;
    }
    if (path !== "/verify") {
      res.writeHead(404).end();
      return;
    }
    const result = await verifyAccessJwt(req.headers["cf-access-jwt-assertion"], {
      issuer,
      audiences,
      getKey,
    }).catch(() => ({ ok: false, reason: "error" }));
    if (result.ok) {
      res.writeHead(204).end();
      return;
    }
    // The host and reason only: never the token or its claims.
    log(`refused ${req.headers["x-forwarded-host"] ?? "?"}: ${result.reason}`);
    res.writeHead(403, { "content-type": "text/plain" }).end("Forbidden");
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const issuer = issuerFrom(process.env.CF_ACCESS_TEAM_DOMAIN);
  const audiences = audiencesFrom(process.env.CF_ACCESS_AUD);
  if (!issuer || !audiences.length) {
    log(
      `NOT CONFIGURED: ${!issuer ? "CF_ACCESS_TEAM_DOMAIN" : "CF_ACCESS_AUD"} is missing or malformed. ` +
        "EVERY admin. and cms. REQUEST IS REFUSED until it is fixed (infra/README.md §5a).",
    );
  }
  const getKey = issuer ? createKeyStore({ issuer, log }) : async () => null;
  const port = Number(process.env.PORT || 9100);
  createServer(createHandler({ issuer, audiences, getKey })).listen(port, "0.0.0.0", () =>
    log(`listening on :${port}`),
  );
}
