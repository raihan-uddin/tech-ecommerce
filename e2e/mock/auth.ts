// Customer auth routes of the mock Store API, in memory, following the merged `phonepass`
// contract (#213 / #734, apps/backend/README.md "Customer login"):
// - register {phone, password, email?} → 200 {token} | 409 {code: "phone_taken" | "email_in_use"};
// - POST /store/customers with that token (no phone needed: it comes from the login; email
//   optional, null when left out);
// - login {identifier (phone in any format, or email), password} → 200 {token} | 401 (same for
//   every failure) | 429 + Retry-After after 5 failures on one account (its phone and email share
//   the count);
// - reset-password {identifier, locale?} → always 201; a link only for accounts with an email;
// - update {token, password} → 200 | 401 (unknown or used token).
// The confirmed email (issue 1588, apps/backend lib/email-confirmation.ts): GET and POST
// /store/customers/me/email-confirmation, a link sent on registration, 3 links a day per address
// (429 recipient_limit) and 3 requests per customer (429); POST /store/customers/email-confirm
// takes both kinds of link. The newest link wins: an older one is refused like an expired one.
import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

type Json = Record<string, unknown>;
type Customer = {
  id: string;
  phone: string;
  email: string | null;
  first_name: string;
  last_name: string;
  password: string | null;
  google?: boolean;
  tokenVersion: number;
  /** The address that was confirmed; the flag is true only while it is still `email`. */
  confirmedEmail?: string | null;
  /** The address confirmed from inside the account (issue 2112); counts while it is `email`. */
  holderEmail?: string | null;
  metadata: Json | null;
};

const PROVIDER = "/auth/customer/phonepass";
const MAX_FAILURES = 5;
const WINDOW_SECONDS = 900;

/** Body keys core accepts (StoreUpdateCustomer, StoreCreateCustomerAddress): anything else → 400. */
const CUSTOMER_KEYS = ["company_name", "first_name", "last_name", "phone", "metadata"];
const ADDRESS_KEYS = [
  "address_name",
  "is_default_shipping",
  "is_default_billing",
  "first_name",
  "last_name",
  "phone",
  "company",
  "address_1",
  "address_2",
  "city",
  "country_code",
  "province",
  "postal_code",
  "metadata",
];

const customers = new Map<string, Customer>();
/** Saved addresses per customer id. */
const addresses = new Map<string, Json[]>();
const registrations = new Map<string, { phone: string; email?: string; password: string }>();
const failures = new Map<string, number>();
const resets = new Map<string, { customer: string; locale: string; fails?: boolean }>();
const emailChanges = new Map<
  string,
  { customer: string; oldEmail: string | null; newEmail: string; locale: string }
>();
/** Open requests to delete the account (issue 223): when, per customer id. */
const deletionRequests = new Map<string, string>();
/** `<topic> <address>` of the emails turned off in the account. */
const emailsOff = new Set<string>();
/** The pending confirm-your-email link per customer id. */
const emailConfirms = new Map<string, { token: string; email: string; locale: string }>();
/** Links sent per address (a day), and requests per customer (15 minutes). */
const confirmLinks = new Map<string, number>();
const confirmRequests = new Map<string, number>();
const MAX_CONFIRM = 3;
const emailNotices: { to: string; stage: "requested" | "completed" }[] = [];
let seq = 0;
const nextId = (p: string) => `${p}_${Date.now().toString(36)}${(seq++).toString(36)}`;

const json = (res: ServerResponse, status: number, body: unknown, headers = {}) => {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
};

/** "01XXXXXXXXX" from 01…, +8801…, 8801…, spaces and dashes; null for anything else. */
function bdMobile(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let d = raw.replace(/[\s-]/g, "").replace(/^\+/, "");
  if (d.startsWith("880")) d = `0${d.slice(3)}`;
  return /^01[3-9]\d{8}$/.test(d) ? d : null;
}

const byEmail = (email: unknown) =>
  typeof email === "string"
    ? [...customers.values()].find((c) => c.email === email.trim().toLowerCase())
    : undefined;

/** The account for a phone (any format) or an email. */
const byIdentifier = (id: unknown) => {
  const phone = bdMobile(id);
  return phone ? customers.get(phone) : byEmail(id);
};

const bearer = (req: IncomingMessage) => /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];

/** The signed-in customer for a `jwt_<id>` or `jwt_<id>_v<n>` bearer token, else undefined. */
export function customerFor(req: IncomingMessage): Customer | undefined {
  const raw = bearer(req);
  if (!raw?.startsWith("jwt_")) return undefined;
  const rest = raw.slice(4);
  const vIdx = rest.lastIndexOf("_v");
  const id = vIdx === -1 ? rest : rest.slice(0, vIdx);
  const ver = vIdx === -1 ? 0 : Number(rest.slice(vIdx + 2));
  const c = [...customers.values()].find((x) => x.id === id);
  if (!c || c.tokenVersion !== ver) return undefined;
  return c;
}

/** An emailed link's token, like the backend's: 32 random bytes, base64url. */
const linkToken = () => randomBytes(32).toString("base64url");

export const emailConfirmed = (c: Customer) => !!c.email && c.confirmedEmail === c.email;
const holderConfirmed = (c: Customer) => emailConfirmed(c) && c.holderEmail === c.email;

/** "Emails" the confirm link; false when the address has had its links for the day. */
function sendConfirmLink(c: Customer, locale: string): boolean {
  const n = (confirmLinks.get(c.email!) ?? 0) + 1;
  confirmLinks.set(c.email!, n);
  if (n > MAX_CONFIRM) return false;
  emailConfirms.set(c.id, { token: linkToken(), email: c.email!, locale });
  return true;
}

const tokenOf = (c: Customer) =>
  c.tokenVersion ? `jwt_${c.id}_v${c.tokenVersion}` : `jwt_${c.id}`;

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
  delete copy.confirmedEmail;
  delete copy.holderEmail;
  return copy;
}

const strong = (p: unknown) =>
  typeof p === "string" && p.length >= 10 && p.length <= 128 && /\d/.test(p);

/** Handles an auth or customer route; returns false for any other path. */
export function handleAuth(req: IncomingMessage, res: ServerResponse, url: URL): boolean {
  const path = url.pathname;
  const method = req.method ?? "GET";
  const run = (fn: (body: Json) => void) => {
    void readBody(req).then(fn);
    return true;
  };

  // Test hook: the latest reset link sent to an email (stands in for reading the inbox).
  if (path === "/__mock/reset-token") {
    const c = byEmail(url.searchParams.get("email"));
    const hit = [...resets].reverse().find(([, r]) => r.customer === c?.id);
    return (json(res, 200, { token: hit?.[0] ?? null, locale: hit?.[1].locale ?? null }), true);
  }

  // Test hook: the backend cannot finish the reset with this link (500 `reset_unfinished`).
  if (path === "/__mock/reset-fails") {
    const hit = resets.get(url.searchParams.get("token") ?? "");
    if (hit) hit.fails = true;
    return (json(res, hit ? 200 : 404, {}), true);
  }

  // Test hook: latest email-change confirmation token & old-address notices (issue 789).
  if (path === "/__mock/email-change-token") {
    const email = (url.searchParams.get("email") ?? "").trim().toLowerCase();
    const hit = [...emailChanges].reverse().find(([, r]) => r.newEmail === email);
    return (
      json(res, 200, {
        token: hit?.[0] ?? null,
        locale: hit?.[1].locale ?? null,
        notices: emailNotices.filter(
          (n) => n.to === (url.searchParams.get("old") ?? "").toLowerCase(),
        ),
      }),
      true
    );
  }

  // Test hooks (issue 1588): the latest confirm-your-email link sent to an address, and marking
  // an address confirmed without one.
  if (path === "/__mock/email-confirm-token") {
    const link = emailConfirms.get(byEmail(url.searchParams.get("email"))?.id ?? "");
    return (json(res, 200, { token: link?.token ?? null, locale: link?.locale ?? null }), true);
  }
  if (path === "/__mock/confirm-email" && method === "POST") {
    const c = byEmail(url.searchParams.get("email"));
    // `?holder=0`: confirmed, but not from inside the account (issue 2112).
    if (c) {
      c.confirmedEmail = c.email;
      c.holderEmail = url.searchParams.get("holder") === "0" ? null : c.email;
    }
    return (json(res, c ? 200 : 404, { ok: !!c }), true);
  }

  // Test hook (issue 2000): the link the Owner starts for an account without an email.
  if (path === "/__mock/email-recovery" && method === "POST") {
    const c = [...customers.values()].find((x) => x.phone === url.searchParams.get("phone"));
    if (!c) return (json(res, 404, { ok: false }), true);
    const tok = `s.${linkToken()}`;
    const newEmail = url.searchParams.get("email") ?? "";
    emailChanges.set(tok, { customer: c.id, oldEmail: c.email, newEmail, locale: "en" });
    return (json(res, 200, { token: tok }), true);
  }

  // Test hook: the customer also signs in with Google, under an email that is not the account's.
  if (path === "/__mock/other-google") {
    const c = [...customers.values()].find((x) => x.phone === url.searchParams.get("phone"));
    if (c) c.google = true;
    return (json(res, c ? 200 : 404, {}), true);
  }

  // Test hook: create a Google-only customer with no password (issue 789).
  if (path === "/__mock/google-customer" && method === "POST") {
    return run((b) => {
      const email = String(b.email ?? "")
        .trim()
        .toLowerCase();
      const c: Customer = {
        id: nextId("cus"),
        phone: String(b.phone ?? ""),
        email,
        first_name: String(b.first_name ?? "Google"),
        last_name: String(b.last_name ?? "User"),
        password: null,
        google: true,
        tokenVersion: 0,
        confirmedEmail: email,
        holderEmail: email,
        metadata: { signed_up_with: "google" },
      };
      customers.set(c.id, c);
      json(res, 200, { customer: publicCustomer(c), token: tokenOf(c) });
    });
  }

  // Test hook: a customer without a phone (like a Google sign-up, #920) so /account/profile
  // renders its editable PhoneInput in e2e (#1292).
  if (path === "/__mock/customer-without-phone" && method === "POST") {
    return run((b) => {
      const email = typeof b.email === "string" ? b.email.trim().toLowerCase() : "";
      const password = typeof b.password === "string" ? b.password : "";
      if (!email || !strong(password)) {
        return json(res, 400, { type: "invalid_data", message: "Invalid email or password" });
      }
      const c: Customer = {
        id: nextId("cus"),
        phone: "",
        email,
        first_name: typeof b.first_name === "string" ? b.first_name : "Nadia",
        last_name: typeof b.last_name === "string" ? b.last_name : "Islam",
        password,
        tokenVersion: 0,
        metadata: null,
      };
      customers.set(c.id, c);
      json(res, 200, { customer: publicCustomer(c) });
    });
  }

  if (path === `${PROVIDER}/register` && method === "POST") {
    return run((b) => {
      const phone = bdMobile(b.phone);
      if (!phone || !strong(b.password)) {
        return json(res, 400, { type: "invalid_data", message: "Invalid phone or password" });
      }
      if (customers.has(phone)) {
        return json(res, 409, {
          type: "conflict",
          code: "phone_taken",
          message: "This mobile number is already registered.",
        });
      }
      const email = b.email ? String(b.email).toLowerCase() : null;
      if (email && [...customers.values()].some((c) => c.email === email)) {
        return json(res, 409, { type: "conflict", code: "email_in_use", message: "Taken" });
      }
      const token = nextId("reg");
      registrations.set(token, {
        phone,
        password: String(b.password),
        ...(b.email ? { email: String(b.email).toLowerCase() } : {}),
      });
      json(res, 200, { token });
    });
  }

  if (path === "/store/customers" && method === "POST") {
    return run((b) => {
      const reg = registrations.get(bearer(req) ?? "");
      if (!reg) return json(res, 401, { type: "unauthorized", message: "Unauthorized" });
      // The number is the login: another one is refused.
      if (b.phone !== undefined && bdMobile(b.phone) !== reg.phone) {
        return json(res, 400, {
          type: "invalid_data",
          message: "The mobile number is your login.",
        });
      }
      if (customers.has(reg.phone)) {
        return json(res, 409, { type: "conflict", code: "phone_taken", message: "taken" });
      }
      const email = typeof b.email === "string" ? b.email.toLowerCase() : null;
      if (email && [...customers.values()].some((other) => other.email === email)) {
        return json(res, 409, { type: "conflict", code: "email_in_use", message: "Taken" });
      }
      const c: Customer = {
        id: nextId("cus"),
        phone: reg.phone,
        email,
        first_name: String(b.first_name ?? ""),
        last_name: String(b.last_name ?? ""),
        password: reg.password,
        tokenVersion: 0,
        metadata: (b.metadata as Json) ?? null,
      };
      customers.set(c.phone, c);
      registrations.delete(bearer(req)!);
      if (c.email) {
        sendConfirmLink(c, req.headers["x-medusa-locale"] === "bn" ? "bn" : "en");
      }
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

  // How the customer can sign in (backend #920).
  if (path === "/store/customers/me/logins" && method === "GET") {
    const c = customerFor(req);
    return (
      c
        ? json(res, 200, { logins: { password: c.password !== null, google: !!c.google } })
        : json(res, 401, { type: "unauthorized", message: "Unauthorized" }),
      true
    );
  }

  // A request to delete the account (issue 223): the password, or Google's answer (code "wrong":
  // another Google account).
  if (path === "/store/customers/me/deletion-request") {
    const c = customerFor(req);
    if (!c) return (json(res, 401, { type: "unauthorized", message: "Unauthorized" }), true);
    const open = () => {
      const created_at = deletionRequests.get(c.id);
      return { deletion_request: created_at ? { created_at } : null };
    };
    if (method === "GET") return (json(res, 200, open()), true);
    if (method === "DELETE") {
      deletionRequests.delete(c.id);
      return (json(res, 200, open()), true);
    }
    return run((b) => {
      const refuse = (status: number, code: string) =>
        json(res, status, { type: "not_allowed", code, message: code });
      if (b.google) {
        if (c.password !== null) return refuse(409, "password_required");
        if ((b.google as Json).code === "wrong") return refuse(403, "wrong_google");
      } else {
        if (c.password === null) return refuse(409, "no_password");
        if (b.current_password !== c.password) return refuse(401, "wrong_password");
      }
      const isNew = !deletionRequests.has(c.id);
      if (isNew) deletionRequests.set(c.id, new Date().toISOString());
      json(res, isNew ? 201 : 200, open());
    });
  }

  // Password change with current password (issue 789).
  if (path === "/store/customers/me/password" && method === "POST") {
    return run((b) => {
      const c = customerFor(req);
      if (!c) return json(res, 401, { type: "unauthorized", message: "Unauthorized" });
      if (c.password === null) {
        return json(res, 409, { type: "not_allowed", code: "no_password", message: "No password" });
      }
      if (!strong(b.new_password)) {
        return json(res, 400, { type: "invalid_data", message: "Weak password" });
      }
      if (c.password !== b.current_password) {
        return json(res, 401, {
          type: "not_allowed",
          code: "wrong_password",
          message: "Wrong password",
        });
      }
      c.password = String(b.new_password);
      c.tokenVersion += 1;
      const google_removed = !!c.google;
      c.google = false;
      json(res, 200, { ok: true, token: tokenOf(c), google_removed });
    });
  }

  // Email change request (issue 789).
  if (path === "/store/customers/me/email" && method === "POST") {
    return run((b) => {
      const c = customerFor(req);
      if (!c) return json(res, 401, { type: "unauthorized", message: "Unauthorized" });
      if (c.password === null) {
        return json(res, 409, { type: "not_allowed", code: "no_password", message: "No password" });
      }
      if (c.password !== b.current_password) {
        return json(res, 401, {
          type: "not_allowed",
          code: "wrong_password",
          message: "Wrong password",
        });
      }
      const nextEmail = String(b.new_email ?? "")
        .trim()
        .toLowerCase();
      if (!nextEmail.includes("@")) {
        return json(res, 400, { type: "invalid_data", message: "Invalid email" });
      }
      if (c.email === nextEmail) {
        return json(res, 400, { type: "not_allowed", code: "same_email", message: "Same email" });
      }
      // As the backend (issue 1557): a taken address gets the same answer, and no link.
      const existing = byEmail(nextEmail);
      if (existing && existing.id !== c.id) return json(res, 200, { ok: true });
      const tok = linkToken();
      emailChanges.set(tok, {
        customer: c.id,
        oldEmail: c.email,
        newEmail: nextEmail,
        locale: b.locale === "bn" ? "bn" : "en",
      });
      if (c.email) emailNotices.push({ to: c.email, stage: "requested" });
      json(res, 200, { ok: true });
    });
  }

  // The confirmed flag and its link (issue 1588).
  if (path === "/store/customers/me/email-confirmation") {
    const c = customerFor(req);
    if (!c) return (json(res, 401, { type: "unauthorized", message: "Unauthorized" }), true);
    if (method === "GET") {
      return (
        json(res, 200, {
          email: c.email,
          confirmed: emailConfirmed(c),
          holder: holderConfirmed(c),
        }),
        true
      );
    }
    return run((b) => {
      const n = (confirmRequests.get(c.id) ?? 0) + 1;
      confirmRequests.set(c.id, n);
      const tooMany = { type: "too_many_requests", message: "Too many requests. Try later." };
      if (n > MAX_CONFIRM) {
        return json(res, 429, tooMany, { "retry-after": String(WINDOW_SECONDS) });
      }
      if (Object.keys(b).some((k) => k !== "locale")) {
        return json(res, 400, { type: "invalid_data", message: "Unrecognized fields" });
      }
      if (!c.email) return json(res, 409, { type: "not_allowed", code: "no_email" });
      if (holderConfirmed(c)) return json(res, 200, { status: "confirmed" });
      if (!sendConfirmLink(c, b.locale === "bn" ? "bn" : "en")) {
        return json(res, 429, { ...tooMany, code: "recipient_limit" }, { "retry-after": "86400" });
      }
      json(res, 200, { status: "sent" });
    });
  }

  // The alert and review emails this account's address gets (issues 1738, 1718).
  if (path === "/store/customers/me/email-preferences") {
    const c = customerFor(req);
    if (!c) return (json(res, 401, { type: "unauthorized", message: "Unauthorized" }), true);
    const mine = () =>
      emailConfirmed(c)
        ? {
            confirmed: true,
            topics: {
              reviews: !emailsOff.has(`reviews ${c.email}`),
              alerts: !emailsOff.has(`alerts ${c.email}`),
            },
          }
        : { confirmed: false };
    if (method === "GET") return (json(res, 200, mine()), true);
    return run((b) => {
      if (
        !["alerts", "reviews"].includes(String(b.topic)) ||
        typeof b.receive !== "boolean" ||
        Object.keys(b).length !== 2
      ) {
        return json(res, 400, { type: "invalid_data", message: "Invalid" });
      }
      if (!emailConfirmed(c)) {
        return json(res, 409, { type: "not_allowed", code: "email_not_confirmed" });
      }
      if (b.receive) emailsOff.delete(`${b.topic} ${c.email}`);
      else emailsOff.add(`${b.topic} ${c.email}`);
      json(res, 200, mine());
    });
  }

  // Both kinds of email link: an email change (issue 789) or confirm your email (issue 1588).
  if (path === "/store/customers/email-confirm" && method === "POST") {
    return run((b) => {
      const tok = String(b.token ?? "");
      const pending = emailChanges.get(tok);
      const link = [...emailConfirms].find(([, l]) => l.token === tok);
      const owner = link && [...customers.values()].find((x) => x.id === link[0]);
      if (owner && owner.email === link[1].email) {
        // Opened while signed in to the link's own account: the holder's confirmation.
        const holder = customerFor(req)?.id === owner.id;
        owner.confirmedEmail = owner.email;
        if (holder) owner.holderEmail = owner.email;
        emailConfirms.delete(owner.id);
        return json(res, 200, { ok: true, kind: "confirmed", holder });
      }
      if (!pending) {
        return json(res, 400, { type: "not_allowed", code: "invalid_token", message: "Invalid" });
      }
      const c = [...customers.values()].find((x) => x.id === pending.customer);
      const wrongNumber = tok.startsWith("s.") && bdMobile(b.phone) !== c?.phone;
      if (!c || c.email !== pending.oldEmail || wrongNumber) {
        return json(res, 400, { type: "not_allowed", code: "invalid_token", message: "Invalid" });
      }
      const existing = byEmail(pending.newEmail);
      if (existing && existing.id !== c.id) {
        return json(res, 409, { type: "not_allowed", code: "email_in_use", message: "Taken" });
      }
      emailChanges.delete(tok);
      // As the backend: every session of the customer is signed out; the same customer's own
      // browser gets a fresh token.
      const sameCustomer = customerFor(req)?.id === c.id;
      c.email = pending.newEmail;
      c.confirmedEmail = pending.newEmail;
      if (sameCustomer) c.holderEmail = pending.newEmail;
      c.tokenVersion += 1;
      if (pending.oldEmail) emailNotices.push({ to: pending.oldEmail, stage: "completed" });
      const done = { ok: true, kind: "changed" };
      json(res, 200, sameCustomer ? { ...done, token: tokenOf(c) } : done);
    });
  }

  // Core validates strictly: `email` is not a field a customer can change, and a phonepass
  // customer's phone is the login (another number, null or "" → 400).
  if (path === "/store/customers/me" && method === "POST") {
    return run((b) => {
      const c = customerFor(req);
      if (!c) return json(res, 401, { type: "unauthorized", message: "Unauthorized" });
      const unknown = Object.keys(b).filter((k) => !CUSTOMER_KEYS.includes(k));
      if (unknown.length) {
        return json(res, 400, { type: "invalid_data", message: `Unrecognized fields: ${unknown}` });
      }
      if ("phone" in b && bdMobile(b.phone) !== c.phone) {
        return json(res, 400, {
          type: "invalid_data",
          message: "The mobile number is your login.",
        });
      }
      if (typeof b.first_name === "string") c.first_name = b.first_name;
      if (typeof b.last_name === "string") c.last_name = b.last_name;
      json(res, 200, { customer: publicCustomer(c) });
    });
  }

  // Saved addresses (core): only the signed-in customer's own; one default shipping address.
  const addr = /^\/store\/customers\/me\/addresses(?:\/([^/]+))?$/.exec(path);
  if (addr) {
    const c = customerFor(req);
    if (!c) return (json(res, 401, { type: "unauthorized", message: "Unauthorized" }), true);
    const own = (addresses.get(c.id) ?? []) as Json[];
    addresses.set(c.id, own);
    const id = addr[1];
    if (!id && method === "GET") {
      return (json(res, 200, { addresses: own, count: own.length, offset: 0, limit: 50 }), true);
    }
    if (method === "POST") {
      return run((b) => {
        const unknown = Object.keys(b).filter((k) => !ADDRESS_KEYS.includes(k));
        if (unknown.length) {
          return json(res, 400, {
            type: "invalid_data",
            message: `Unrecognized fields: ${unknown}`,
          });
        }
        const target = id ? own.find((a) => a.id === id) : { id: nextId("cuaddr") };
        if (target) {
          if (b.is_default_shipping) for (const a of own) a.is_default_shipping = false;
          Object.assign(target, b);
          if (!id) own.push({ is_default_shipping: false, ...target });
        }
        // An unknown id changes nothing and still answers with the customer (core's selector).
        json(res, 200, { customer: publicCustomer(c) });
      });
    }
    if (id && method === "DELETE") {
      addresses.set(
        c.id,
        own.filter((a) => a.id !== id),
      );
      return (
        json(res, 200, { id, object: "address", deleted: true, parent: publicCustomer(c) }),
        true
      );
    }
  }

  if (path === PROVIDER && method === "GET") {
    return (json(res, 405, { message: "Method not allowed" }), true);
  }

  if (path === PROVIDER && method === "POST") {
    return run((b) => {
      const c = byIdentifier(b.identifier);
      // One count per account (phone and email share it), else per what was typed.
      const key = c?.phone ?? String(b.identifier ?? "");
      if ((failures.get(key) ?? 0) >= MAX_FAILURES) {
        return json(
          res,
          429,
          { type: "too_many_requests", message: "Too many requests. Try later." },
          { "retry-after": String(WINDOW_SECONDS) },
        );
      }
      if (!c || c.password !== b.password) {
        failures.set(key, (failures.get(key) ?? 0) + 1);
        return json(res, 401, { type: "unauthorized", message: "Wrong phone/email or password" });
      }
      failures.delete(key);
      json(res, 200, { token: tokenOf(c) });
    });
  }

  if (path === `${PROVIDER}/reset-password` && method === "POST") {
    return run((b) => {
      const c = byIdentifier(b.identifier);
      if (c?.email) {
        resets.set(nextId("rst"), { customer: c.id, locale: b.locale === "bn" ? "bn" : "en" });
      }
      // Like the backend (res.sendStatus(201)): plain text, not JSON.
      res.writeHead(201, { "content-type": "text/plain; charset=utf-8" });
      res.end("Created");
    });
  }

  if (path === `${PROVIDER}/update` && method === "POST") {
    return run((b) => {
      if (!strong(b.password)) return json(res, 400, { type: "invalid_data", message: "Weak" });
      const r = resets.get(String(b.token ?? ""));
      const c = [...customers.values()].find((x) => x.id === r?.customer);
      if (!c) return json(res, 401, { type: "unauthorized", message: "Invalid or expired token" });
      c.password = String(b.password);
      resets.delete(String(b.token));
      if (r?.fails) return json(res, 500, { type: "unexpected_state", code: "reset_unfinished" });
      json(res, 200, { success: true });
    });
  }

  return false;
}
