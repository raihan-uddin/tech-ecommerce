import { normalizeBdMobile } from "@technova/ui";

// Sign-in form rules (#214-#216), shared by the browser (instant errors) and the server actions
// (the check that counts). Pure: no Medusa calls here. Backend contract: #213 (phonepass).

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX = 200;

export type FieldError = "required" | "invalid" | "weak" | "mismatch";
export type Errors<F extends string> = Partial<Record<F, FieldError>>;
type Parsed<F extends string, V> = { ok: true; value: V } | { ok: false; errors: Errors<F> };

const text = (form: FormData, k: string, max = MAX) => {
  const v = form.get(k);
  return typeof v === "string" ? v.trim().slice(0, max) : "";
};
/** Passwords are not trimmed: spaces are allowed and count. */
const raw = (form: FormData, k: string) => {
  const v = form.get(k);
  return typeof v === "string" ? v.slice(0, MAX) : "";
};

/** #213: 10-128 characters with at least one digit. */
export const strongPassword = (p: string) => p.length >= 10 && p.length <= 128 && /\d/.test(p);

/** The token in an email link to /account/confirm-email: 32 random bytes, base64url. */
export const isEmailToken = (token: string) => /^[\w-]{43}$/.test(token);

/** The token of a link that staff started, opened on /account/add-email (issue 2000). */
export const isStaffEmailToken = (token: string) => /^s\.[\w-]{43}$/.test(token);

/** The backend's rate-limit windows are 15 minutes. */
const DEFAULT_WAIT_MINUTES = 15;

/** A 429's Retry-After (seconds) as whole minutes; missing, a date or junk → 15. */
export function waitMinutes(retryAfter: string | null): number {
  const s = Number(retryAfter);
  return retryAfter && Number.isFinite(s) && s > 0 ? Math.ceil(s / 60) : DEFAULT_WAIT_MINUTES;
}

const SAME_ORIGIN = "https://same.invalid";

function hasControl(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

const hasControlOrSpace = (s: string) => hasControl(s) || /\s/.test(s);

/**
 * The longest `next` kept (lead review of PR 1527): it now carries the query string and rides in
 * the Google pending cookie (lib/google-sign-in.ts), which the browser drops silently past ~4 KB.
 */
export const NEXT_MAX = 1024;

/**
 * Where to go after signing in: a same-site path only ("/…", never "//host", "/\host", encoded
 * variants or an external URL), so the `next` parameter cannot send people to another site.
 */
export function safeNext(next: unknown, fallback = "/"): string {
  if (typeof next !== "string" || !next.startsWith("/") || next.startsWith("//")) return fallback;
  if (next.length > NEXT_MAX) return fallback;
  if (hasControlOrSpace(next) || next.includes("\\")) return fallback;

  // Inspect the path part (before ? or #) raw and after repeated percent-decoding so encoded
  // slashes/backslashes (/%2f, /%5c, /%252f, …) cannot smuggle a protocol-relative redirect.
  const cut = next.search(/[?#]/);
  const rawPath = cut === -1 ? next : next.slice(0, cut);
  let decodedPath = rawPath;
  for (let i = 0; i < 3; i++) {
    try {
      const once = decodeURIComponent(decodedPath);
      if (once === decodedPath) break;
      decodedPath = once;
    } catch {
      return fallback;
    }
    if (
      !decodedPath.startsWith("/") ||
      decodedPath.startsWith("//") ||
      decodedPath.includes("\\") ||
      hasControlOrSpace(decodedPath)
    ) {
      return fallback;
    }
  }

  // Also reject encoded control characters (e.g. CRLF, NUL) in the query or hash. Checked on the
  // raw text, not decoded, so a stray "%" in an otherwise valid query still works.
  if (cut !== -1 && /%(?:[01][0-9a-f]|7f)/i.test(next.slice(cut))) return fallback;

  try {
    const u = new URL(next, SAME_ORIGIN);
    if (u.origin !== SAME_ORIGIN || !u.pathname.startsWith("/") || u.pathname.startsWith("//")) {
      return fallback;
    }
  } catch {
    return fallback;
  }
  return next;
}

/**
 * `path` with the visit's query string, so signed-out visitors return to the same filtered or
 * edited view after login (`next` is rebuilt as a same-site path by safeNext either way).
 */
export function withQuery(path: string, sp: Record<string, string | string[] | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    for (const x of Array.isArray(v) ? v : v === undefined ? [] : [v]) q.append(k, x);
  }
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}

export type LoginField = "identifier" | "password";
export interface LoginInput {
  /** "01XXXXXXXXX" for the mobile tab, a lowercase email for the email tab. */
  phone?: string;
  email?: string;
  password: string;
}

export function parseLogin(form: FormData): Parsed<LoginField, LoginInput> {
  const errors: Errors<LoginField> = {};
  const byEmail = form.get("by") === "email";
  const identifier = text(form, "identifier");
  const password = raw(form, "password");
  let id: { phone: string } | { email: string } | null = null;
  if (!identifier) errors.identifier = "required";
  else if (byEmail) {
    if (EMAIL.test(identifier)) id = { email: identifier.toLowerCase() };
    else errors.identifier = "invalid";
  } else {
    const phone = normalizeBdMobile(identifier);
    if (phone) id = { phone };
    else errors.identifier = "invalid";
  }
  if (!password) errors.password = "required";
  if (!id || Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { ...id, password } };
}

export type RegisterField = "first_name" | "last_name" | "phone" | "email" | "password" | "terms";
export interface RegisterInput {
  first_name: string;
  last_name: string;
  phone: string;
  email?: string;
  password: string;
}

export function parseRegister(form: FormData): Parsed<RegisterField, RegisterInput> {
  const errors: Errors<RegisterField> = {};
  const first_name = text(form, "first_name");
  const last_name = text(form, "last_name");
  const rawPhone = text(form, "phone", 40);
  const phone = normalizeBdMobile(rawPhone);
  const email = text(form, "email").toLowerCase();
  const password = raw(form, "password");
  if (!first_name) errors.first_name = "required";
  if (!rawPhone) errors.phone = "required";
  else if (!phone) errors.phone = "invalid";
  if (email && !EMAIL.test(email)) errors.email = "invalid";
  if (!password) errors.password = "required";
  else if (!strongPassword(password)) errors.password = "weak";
  if (form.get("terms") !== "on") errors.terms = "required";
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: { first_name, last_name, phone: phone!, ...(email ? { email } : {}), password },
  };
}

export function parseForgot(form: FormData): Parsed<"email", { email: string }> {
  const email = text(form, "email").toLowerCase();
  if (!email) return { ok: false, errors: { email: "required" } };
  if (!EMAIL.test(email)) return { ok: false, errors: { email: "invalid" } };
  return { ok: true, value: { email } };
}

export type ResetField = "password" | "confirm";
export function parseReset(
  form: FormData,
): Parsed<ResetField | "token", { token: string; password: string }> {
  const errors: Errors<ResetField | "token"> = {};
  const token = text(form, "token", 2000);
  const password = raw(form, "password");
  if (!token) errors.token = "required";
  if (!password) errors.password = "required";
  else if (!strongPassword(password)) errors.password = "weak";
  if (password && raw(form, "confirm") !== password) errors.confirm = "mismatch";
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { token, password } };
}

export type PasswordChangeField = "current_password" | "new_password" | "confirm";
export function parsePasswordChange(
  form: FormData,
): Parsed<PasswordChangeField, { current_password: string; new_password: string }> {
  const errors: Errors<PasswordChangeField> = {};
  const current_password = raw(form, "current_password");
  const new_password = raw(form, "new_password");
  if (!current_password) errors.current_password = "required";
  if (!new_password) errors.new_password = "required";
  else if (!strongPassword(new_password)) errors.new_password = "weak";
  if (new_password && raw(form, "confirm") !== new_password) errors.confirm = "mismatch";
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { current_password, new_password } };
}

export type EmailChangeField = "new_email" | "current_password";
export function parseEmailChange(
  form: FormData,
): Parsed<EmailChangeField, { new_email: string; current_password: string }> {
  const errors: Errors<EmailChangeField> = {};
  const new_email = text(form, "new_email", 254).toLowerCase();
  const current_password = raw(form, "current_password");
  if (!new_email) errors.new_email = "required";
  else if (!EMAIL.test(new_email)) errors.new_email = "invalid";
  if (!current_password) errors.current_password = "required";
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { new_email, current_password } };
}
