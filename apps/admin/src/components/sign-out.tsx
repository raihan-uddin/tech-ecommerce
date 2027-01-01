"use client";

import { Button } from "@technova/ui";
import { useState } from "react";
import { knownError } from "../lib/messages.ts";
import { clearTypedCoupons } from "./promotions/typed-coupon.ts";
import { clearRecent } from "./ui/use-recent.ts";
import { useReady } from "./use-ready.ts";

export function SignOut() {
  const ready = useReady();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onClick() {
    setPending(true);
    setError(null);
    try {
      const res = await fetch("/api/session/logout", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: "{}",
      });
      if (!res.ok) throw new Error(String(res.status));
      clearRecent();
      clearTypedCoupons();
      // A full load, so nothing the signed-in pages kept in memory stays.
      window.location.assign("/login");
    } catch {
      setError(knownError(null));
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <Button variant="secondary" onClick={onClick} disabled={!ready} loading={pending}>
        Sign out
      </Button>
      {error ? (
        <p role="alert" className="text-caption text-status-danger-text">
          {error}
        </p>
      ) : null}
    </div>
  );
}
