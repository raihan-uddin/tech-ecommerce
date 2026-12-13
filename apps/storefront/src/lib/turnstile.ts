// Cloudflare Turnstile (issue 34). The widget (components/Turnstile.tsx) puts its token into the
// form as `cf-turnstile-response`; the server actions pass it to the backend in a header, and
// the backend answers 403 `turnstile_failed` when the check fails. Off when no site key is set.

/** The hidden field Turnstile adds to the form it is rendered in. */
export const TURNSTILE_FIELD = "cf-turnstile-response";
const HEADER = "x-turnstile-token";
/** Cloudflare's tokens are at most 2048 characters; only token characters are passed on. */
const TOKEN = /^[\w.:-]{1,2048}$/;

/** `x-turnstile-token` from the submitted form, or nothing (widget off or not solved). */
export function turnstileHeader(form: FormData): Record<string, string> {
  const token = form.get(TURNSTILE_FIELD);
  return typeof token === "string" && TOKEN.test(token) ? { [HEADER]: token } : {};
}

/**
 * The backend refused the bot check: 403 with `type` (plain fetch, JSON body) or the message
 * (the Medusa SDK keeps only `message`) naming Turnstile. Another 403 (e.g. "may not review")
 * is not one.
 */
export function isTurnstileFailure(status: number | undefined, typeOrMessage: unknown): boolean {
  return status === 403 && typeof typeOrMessage === "string" && /turnstile/i.test(typeOrMessage);
}
