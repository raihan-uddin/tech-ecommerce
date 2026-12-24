// The "stop these emails" link (issues 1738, 1718), as the backend answers it: POST
// /store/email-opt-out {token, action}. `stop` → 200 {ok, topic, undo}, safe to repeat; `undo` with
// that answer's token → 200 {ok}; anything else the one 400 `invalid_token`. A mock token is
// `<o|s|p>.<name>.<43 characters>`: `o` is about review requests, the others about alerts. A name
// starting with "dead" is refused, "rate" is a 429, "fail" a 503, and "late" stops but its undo is
// refused. GET /__mock/email-opt-out?token= says what was asked for last, and how often.
import type { IncomingMessage, ServerResponse } from "node:http";

const asked = new Map<string, { action: string; times: number }>();
/** Undo token → the link it takes back. */
const undos = new Map<string, string>();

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
    const refuse = () =>
      json(res, 400, { type: "not_allowed", code: "invalid_token", message: "Invalid" });
    const note = (key: string) =>
      asked.set(key, { action, times: (asked.get(key)?.times ?? 0) + 1 });
    if (action === "undo") {
      const link = undos.get(token);
      if (!link || link.includes(".late")) return refuse();
      note(link);
      return json(res, 200, { ok: true });
    }
    const m = /^([osp])\.(\w+)\.[\w-]{43}$/.exec(token);
    if (!m || action !== "stop" || m[2]!.startsWith("dead")) return refuse();
    if (m[2]!.startsWith("rate")) {
      return json(res, 429, { type: "too_many_requests" }, { "retry-after": "120" });
    }
    if (m[2]!.startsWith("fail")) return json(res, 503, { type: "unavailable" });
    note(token);
    const undo = `emout_${undos.size}.1800000000.${"u".repeat(43)}`;
    undos.set(undo, token);
    json(res, 200, { ok: true, topic: m[1] === "o" ? "reviews" : "alerts", undo });
  });
  return true;
}
