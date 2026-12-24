// The "stop these emails" link (issues 1738, 1718), as the backend answers it: POST
// /store/email-opt-out {token, action} → 200 {ok, topic}, safe to repeat, or the one 400
// `invalid_token`. A mock token is `<o|s|p>.<name>.<43 characters>`: `o` is about review requests,
// the others about alerts. A name starting with "dead" is refused, "rate" is a 429 and "fail" a 503.
// GET /__mock/email-opt-out?token= says what was asked for last, and how often.
import type { IncomingMessage, ServerResponse } from "node:http";

const asked = new Map<string, { action: string; times: number }>();

const json = (
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) => {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
};

/** Handles the route and its test hook; returns false for any other path. */
export function handleEmailOptOut(req: IncomingMessage, res: ServerResponse, url: URL): boolean {
  if (url.pathname === "/__mock/email-opt-out") {
    json(res, 200, asked.get(url.searchParams.get("token") ?? "") ?? { action: null, times: 0 });
    return true;
  }
  if (url.pathname !== "/store/email-opt-out" || req.method !== "POST") return false;
  let raw = "";
  req.on("data", (chunk) => (raw += String(chunk)));
  req.on("end", () => {
    const { token = "", action = "" } = JSON.parse(raw || "{}") as Record<string, string>;
    const m = /^([osp])\.(\w+)\.[\w-]{43}$/.exec(token);
    if (!m || m[2]!.startsWith("dead")) {
      return json(res, 400, { type: "not_allowed", code: "invalid_token", message: "Invalid" });
    }
    if (m[2]!.startsWith("rate")) {
      return json(res, 429, { type: "too_many_requests" }, { "retry-after": "120" });
    }
    if (m[2]!.startsWith("fail")) return json(res, 503, { type: "unavailable" });
    asked.set(token, { action, times: (asked.get(token)?.times ?? 0) + 1 });
    json(res, 200, { ok: true, topic: m[1] === "o" ? "reviews" : "alerts" });
  });
  return true;
}
