import { createServer } from "node:http";

const port = Number(process.env.PORT ?? 4011);
const log = [];
/** Scripted answers for the next matching requests (e2e/states.spec.ts). */
let overrides = [];
/** Headers of the last request per path, to check what the app sends. */
const seenHeaders = new Map();
const rightEmail = "staff@example.com";
const rightPassword = "right-password";

function token(claims) {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

function send(res, status, body, extra) {
  const payload = body === undefined ? "" : JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    ...extra,
  });
  res.end(payload);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  log.push(`${req.method} ${url.pathname}`);
  if (req.method === "GET" && url.pathname === "/health") return send(res, 200, { ok: true });
  if (req.method === "GET" && url.pathname === "/log") return send(res, 200, log);
  if (req.method === "POST" && url.pathname === "/log/reset") {
    log.length = 0;
    overrides = [];
    seenHeaders.clear();
    return send(res, 204);
  }
  if (req.method === "GET" && url.pathname === "/fake/headers") {
    return send(res, 200, seenHeaders.get(url.searchParams.get("path")) ?? null);
  }

  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (req.method === "POST" && url.pathname === "/fake/answer") {
    overrides.push({ skip: 0, ...JSON.parse(raw) });
    return send(res, 204);
  }
  seenHeaders.set(url.pathname, { ...req.headers, "x-body-length": String(raw.length) });
  const scripted = overrides.find((o) => o.method === req.method && o.path === url.pathname);
  if (scripted) {
    if (scripted.skip > 0) scripted.skip -= 1;
    else {
      overrides = overrides.filter((o) => o !== scripted);
      if (scripted.delayMs) await new Promise((r) => setTimeout(r, scripted.delayMs));
      if (scripted.close) return req.socket.destroy();
      return send(res, scripted.status, scripted.body);
    }
  }
  let body = {};
  if (raw) {
    try {
      body = JSON.parse(raw);
    } catch {
      body = {};
    }
  }

  if (req.method === "POST" && url.pathname === "/auth/user/emailpass") {
    if (body.email === rightEmail && body.password === rightPassword) {
      return send(res, 200, {
        token: token({ iat: Math.floor(Date.now() / 1000), actor_id: "user_1" }),
      });
    }
    return send(res, 401, { message: "User with this email does not exist" });
  }

  if (req.method === "POST" && url.pathname === "/auth/token/refresh") {
    return send(res, 200, {
      token: token({ iat: Math.floor(Date.now() / 1000), actor_id: "user_1" }),
    });
  }

  if (req.method === "POST" && url.pathname === "/auth/session") {
    // As in production: the session cookie is Secure, so it is set only on a request marked https.
    const https = req.headers["x-forwarded-proto"] === "https";
    return send(
      res,
      200,
      { user: { id: "user_1" } },
      https ? { "set-cookie": "connect.sid=test-session; Path=/; HttpOnly; Secure" } : {},
    );
  }

  if (req.method === "DELETE" && url.pathname === "/auth/session") {
    const cookie = req.headers.cookie ?? "";
    if (!cookie.includes("connect.sid=test-session"))
      return send(res, 401, { message: "no session" });
    return send(res, 200, {});
  }

  if (req.method === "GET" && url.pathname === "/admin/me/permissions") {
    const auth = req.headers.authorization ?? "";
    if (!auth.startsWith("Bearer ")) return send(res, 401, { message: "unauthorized" });
    return send(res, 200, {
      role: "sales",
      permissions: ["orders.view"],
      hidden_menu: ["/settings/users"],
    });
  }

  const bearer = (req.headers.authorization ?? "").startsWith("Bearer ");
  if (url.pathname.startsWith("/admin/") && !bearer) {
    return send(res, 401, { message: "unauthorized" });
  }
  if (req.method === "POST" && url.pathname === "/admin/uploads") {
    if (!(req.headers["content-type"] ?? "").startsWith("multipart/form-data")) {
      return send(res, 415, { message: "Send the request body as JSON." });
    }
    return send(res, 200, { files: [{ id: "file_1", url: "https://media.example/a.png" }] });
  }
  const product = url.pathname.match(/^\/admin\/products\/([\w-]+)$/);
  if (product && req.method === "GET") return send(res, 200, { product: { id: product[1] } });
  if (product && req.method === "POST") {
    return send(res, 200, { product: { id: product[1], title: body.title } });
  }

  send(res, 404, { message: "not found" });
});

server.listen(port, "127.0.0.1");
