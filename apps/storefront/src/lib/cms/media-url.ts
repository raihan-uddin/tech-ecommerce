/**
 * A guide image may be served only from the configured media bucket, or from this
 * site (a relative URL). Localhost is allowed when R2 is unset, which is local dev.
 * `javascript:`, `data:` and any other host are dropped before they reach a page.
 */
export function allowedMediaUrl(url: string, fileBase = process.env.PAYLOAD_S3_FILE_URL): boolean {
  if (url.startsWith("/") && !url.startsWith("//")) return true;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
  const host = parsed.hostname.toLowerCase();
  if (host === "localhost" || host === "127.0.0.1") return parsed.protocol === "http:";
  const base = fileBase;
  if (!base) return false;
  try {
    return new URL(base).hostname.toLowerCase() === host && parsed.protocol === "https:";
  } catch {
    return false;
  }
}
