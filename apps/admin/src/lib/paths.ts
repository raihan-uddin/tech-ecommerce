/** A path on this app. Rejects protocol-relative and backslash URLs. */
export function safeNext(value: string | null | undefined): string {
  if (!value) return "/";
  if (!value.startsWith("/") || value.startsWith("//")) return "/";
  if (value.includes("\\") || value.includes("\0") || /[\r\n]/.test(value)) return "/";
  if (value.includes("://")) return "/";
  return value;
}

export function loginPath(next: string): string {
  const safe = safeNext(next);
  if (safe === "/" || safe === "/login") return "/login";
  return `/login?next=${encodeURIComponent(safe)}`;
}
