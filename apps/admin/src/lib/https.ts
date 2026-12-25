import { requestIsHttps } from "./session-cookie.ts";

export function requestHttps(request: Request): boolean {
  const url = new URL(request.url);
  return requestIsHttps({
    protocol: url.protocol,
    forwardedProto: request.headers.get("x-forwarded-proto"),
  });
}
