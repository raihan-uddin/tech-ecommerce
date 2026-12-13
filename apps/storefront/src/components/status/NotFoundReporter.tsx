"use client";

import { useEffect, useRef } from "react";
import { notFoundReport } from "../../lib/not-found-report.ts";

/**
 * Tells the shop that this address was missing (issue 517), once per page view, so the 404 log in
 * admin can suggest a redirect. Sends the path and the referrer's origin only, to our own server;
 * no cookie, no consent needed. Draws nothing.
 */
export function NotFoundReporter() {
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    const body = notFoundReport(window.location.pathname, document.referrer);
    if (!body) return;
    const json = JSON.stringify(body);
    try {
      if (
        navigator.sendBeacon?.("/api/not-found", new Blob([json], { type: "application/json" }))
      ) {
        return;
      }
    } catch {
      // Fall through to fetch.
    }
    void fetch("/api/not-found", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: json,
      keepalive: true,
    }).catch(() => {});
  }, []);
  return null;
}
