// Customer auth routes of the mock Store API, in memory: the `phonepass` contract agreed for #213
// (lead, 3 Dec). Register → POST /store/customers with the registration token → login; 409
// `phone_taken`; 5 failed logins for one phone/email → 429; reset by email only:
// reset-password {identifier} always 201, then update {token, password}.
import type { IncomingMessage, ServerResponse } from "node:http";

type Json = Record<string, unknown>;
type Customer = {
  id: string;
  phone: string;
  email: string | null;
  first_name: string;
  last_name: string;
  password: string;
  metadata: Json | null;
};

const PROVIDER = "/auth/customer/phonepass";
const MAX_FAILURES = 5;

const customers = new Map<string, Customer>();
const registrations = new Map<string, { phone: string; email?: string; password: string }>();
const failures = new Map<string, number>();
const resets = new Map<string, string>();
let seq = 0;
const nextId = (p: string) => `${p}_${Date.now().toString(36)}${(seq++).toString(36)}`;

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

const byEmail = (email: unknown) =>
  typeof email === "string" ? [...customers.values()].find((c) => c.email === email) : undefined;

const bearer = (req: IncomingMessage) => /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];

/** The signed-in customer for a `jwt_<id>` bearer token (what login returns), else undefined. */
export function customerFor(req: IncomingMessage): Customer | undefined {
  const id = bearer(req)?.replace(/^jwt_/, "");
  return [...customers.values()].find((c) => c.id === id);
}

function readBody(req: IncomingMessage): Promise<Json> {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => resolve(raw ? (JSON.parse(raw) as Json) : {}));
  });
}

/** The customer as the Store API returns it: never the password. */
function publicCustomer(c: Customer) {
  const copy: Partial<Customer> = { ...c };
  delete copy.password;
  return copy;
}

/** Handles an auth or customer route; returns false for any other path. */
export function handleAuth(req: IncomingMessage, res: ServerResponse, url: URL): boolean {
  const path = url.pathname;
  const method = req.method ?? "GET";
  const run = (fn: (body: Json) => void) => {
    void readBody(req).then(fn);
    return true;
  };

  // Test hook: the latest reset token sent to an email (stands in for reading the inbox).
  if (path === "/__mock/reset-token") {
    const c = byEmail(url.searchParams.get("email"));
    const token = [...resets].reverse().find(([, id]) => id === c?.id)?.[0] ?? null;
    return (json(res, 200, { token }), true);
  }

  if (path === `${PROVIDER}/register` && method === "POST") {
    return run((b) => {
      const phone = String(b.phone ?? "");
      if (customers.has(phone) || (b.email && byEmail(b.email))) {
        return json(res, 409, {
          type: "phone_taken",
          message: "This number already has an account",
        });
      }
      const token = nextId("reg");
      registrations.set(token, {
        phone,
        password: String(b.password),
        ...(b.email ? { email: String(b.email) } : {}),
      });
      json(res, 200, { token });
    });
  }

  if (path === "/store/customers" && method === "POST") {
    return run((b) => {
      const reg = registrations.get(bearer(req) ?? "");
      if (!reg) return json(res, 401, { type: "unauthorized", message: "Unauthorized" });
      if (customers.has(reg.phone))
        return json(res, 409, { type: "phone_taken", message: "taken" });
      const c: Customer = {
        id: nextId("cus"),
        phone: reg.phone,
        email: reg.email ?? null,
        first_name: String(b.first_name ?? ""),
        last_name: String(b.last_name ?? ""),
        password: reg.password,
        metadata: (b.metadata as Json) ?? null,
      };
      customers.set(c.phone, c);
      registrations.delete(bearer(req)!);
      json(res, 200, { customer: publicCustomer(c) });
    });
  }

  if (path === "/store/customers/me" && method === "GET") {
    const c = customerFor(req);
    return (
      c
        ? json(res, 200, { customer: publicCustomer(c) })
        : json(res, 401, { type: "unauthorized", message: "Unauthorized" }),
      true
    );
  }

  if (path === PROVIDER && method === "POST") {
    return run((b) => {
      const key = String(b.phone ?? b.email ?? "");
      if ((failures.get(key) ?? 0) >= MAX_FAILURES) {
        return json(res, 429, { type: "too_many_requests", message: "Too many attempts" });
      }
      const c = b.phone ? customers.get(String(b.phone)) : byEmail(b.email);
      if (!c || c.password !== b.password) {
        failures.set(key, (failures.get(key) ?? 0) + 1);
        return json(res, 401, { type: "unauthorized", message: "Invalid credentials" });
      }
      failures.delete(key);
      json(res, 200, { token: `jwt_${c.id}` });
    });
  }

  if (path === `${PROVIDER}/reset-password` && method === "POST") {
    return run((b) => {
      const c = byEmail(b.identifier);
      if (c) resets.set(nextId("rst"), c.id);
      json(res, 201, {});
    });
  }

  if (path === `${PROVIDER}/update` && method === "POST") {
    return run((b) => {
      const id = resets.get(String(b.token ?? ""));
      const c = [...customers.values()].find((x) => x.id === id);
      if (!c) return json(res, 401, { type: "unauthorized", message: "Invalid or expired token" });
      c.password = String(b.password);
      resets.delete(String(b.token));
      json(res, 200, { success: true });
    });
  }

  return false;
}
