"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { AUTH_EVENT_COOKIE, parseAuthEvent } from "../../lib/analytics.ts";
import { track } from "./track.ts";

/**
 * GA4 sign_up / login (issue 552): the server's redirect after a sign-in leaves a marker cookie
 * (lib/auth-session.ts markAuthEvent); the page it lands on sends the event once and deletes the
 * marker, also after a client-side navigation. Rendered by Consent, so only where GA4 is set up.
 */
export function TrackAuth() {
  const pathname = usePathname();
  useEffect(() => {
    const raw = document.cookie
      .split(";")
      .map((c) => c.trim())
      .find((c) => c.startsWith(`${AUTH_EVENT_COOKIE}=`))
      ?.slice(AUTH_EVENT_COOKIE.length + 1);
    if (raw === undefined) return;
    document.cookie = `${AUTH_EVENT_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
    const e = parseAuthEvent(decodeURIComponent(raw));
    if (e) track(e.name, e.params);
  }, [pathname]);
  return null;
}
