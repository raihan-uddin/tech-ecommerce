"use client";

import { useEffect, useRef, useState } from "react";
import { turnstileSiteKey } from "../lib/actions/turnstile.ts";

// Cloudflare Turnstile bot check (issue 34), rendered inside a protected form. Managed mode,
// "interaction-only": most shoppers see nothing; the widget adds the hidden
// `cf-turnstile-response` field the server action passes on (lib/turnstile.ts). Nothing renders
// and no script loads while the site key is unset. A security measure, not analytics: it does
// not wait for cookie consent. Allowed by the CSP (lib/security-headers.ts). Place it next to the
// submit button inside a wrapper, so its empty box adds no gap to the form; each form shows the
// "check failed" message (`turnstile.failed`) with its other errors.

const SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

interface TurnstileApi {
  render: (el: HTMLElement, opts: { sitekey: string; appearance: string }) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
}
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loading: Promise<TurnstileApi> | undefined;

/** Loads Cloudflare's script once per page, only when a protected form is shown. */
function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SRC;
    s.async = true;
    s.onload = () =>
      window.turnstile ? resolve(window.turnstile) : reject(new Error("no turnstile"));
    s.onerror = () => {
      loading = undefined;
      s.remove();
      reject(new Error("turnstile script failed"));
    };
    document.head.appendChild(s);
  });
  return loading;
}

/**
 * `reset`: the form's action state; each new value (a submit came back) gets a fresh token,
 * since a token is single use.
 */
export function Turnstile({ reset }: { reset: unknown }) {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const [siteKey, setSiteKey] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    turnstileSiteKey()
      .then((key) => live && setSiteKey(key))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!siteKey) return;
    let live = true;
    loadTurnstile()
      .then((api) => {
        if (live && box.current) {
          widget.current = api.render(box.current, {
            sitekey: siteKey,
            appearance: "interaction-only",
          });
        }
      })
      .catch((err) => console.warn("Turnstile unavailable", err));
    return () => {
      live = false;
      if (widget.current) window.turnstile?.remove(widget.current);
      widget.current = null;
    };
  }, [siteKey]);

  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (widget.current) window.turnstile?.reset(widget.current);
  }, [reset]);

  return siteKey ? <div ref={box} /> : null;
}
