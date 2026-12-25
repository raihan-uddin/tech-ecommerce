/** Stands for this app's own origin while a path is checked. Never requested. */
const HERE = "http://admin.invalid";

/**
 * A path on this app, or the start page. The value is read the way a browser reads it (which
 * drops tabs and line breaks, and treats a backslash as a slash), and the path that comes out of
 * that reading is the one returned, so what was checked is what is opened.
 */
export function safeNext(value: string | null | undefined): string {
  if (!value?.startsWith("/") || hasControlCharacter(value)) return "/";
  let url: URL;
  try {
    url = new URL(value, HERE);
  } catch {
    return "/";
  }
  // "/.//host" resolves to the path "//host", which is an address of its own when opened again.
  if (url.origin !== HERE || url.pathname.startsWith("//")) return "/";
  return url.pathname + url.search + url.hash;
}

function hasControlCharacter(value: string): boolean {
  return /\p{Cc}/u.test(value);
}

export function loginPath(next: string): string {
  const safe = safeNext(next);
  if (safe === "/" || safe === "/login") return "/login";
  return `/login?next=${encodeURIComponent(safe)}`;
}
