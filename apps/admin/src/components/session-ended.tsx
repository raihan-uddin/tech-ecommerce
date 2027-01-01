"use client";

import { useEffect, useState } from "react";
import { SIGN_IN_ERRORS } from "../lib/messages.ts";

/**
 * Drawn when the shop API refused the session (issue 2322). It drops the cookie with a same-origin
 * POST, then opens the sign-in page. A plain link or redirect could not do it: a GET that signs
 * out would let any other site sign staff out.
 */
export function SessionEnded() {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    fetch("/api/session/clear", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: "{}",
    })
      .then((res) => {
        if (!res.ok) throw new Error(String(res.status));
        // A full load, so nothing the signed-in pages kept in memory stays.
        window.location.replace("/login?error=expired");
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, []);

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col justify-center px-4">
      <p role={failed ? "alert" : "status"} className="text-body text-fg-primary">
        {failed ? SIGN_IN_ERRORS.unavailable : SIGN_IN_ERRORS.expired}
      </p>
    </main>
  );
}
