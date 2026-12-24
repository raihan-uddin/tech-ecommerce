"use client";

import { Button } from "@technova/ui";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { placedOrderState } from "../../lib/actions/placed-order.ts";
import { watchPlacedOrder, type PlacedOrderWatch } from "../../lib/placed-order-watch.ts";

/**
 * On the confirmation page while the placed order cannot be read (issue 2109): asks by itself and
 * with the button whether it can be read now, and loads the page again only then
 * (lib/placed-order-watch.ts).
 */
export function PlacedOrderRefresh({ label }: { label: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const watch = useRef<PlacedOrderWatch | null>(null);
  useEffect(() => {
    const started = watchPlacedOrder({
      ask: placedOrderState,
      ready: () => router.refresh(),
      hidden: () => document.hidden,
    });
    watch.current = started;
    document.addEventListener("visibilitychange", started.visibility);
    return () => {
      started.stop();
      document.removeEventListener("visibilitychange", started.visibility);
    };
  }, [router]);
  return (
    <Button
      variant="secondary"
      size="lg"
      loading={busy}
      onClick={async () => {
        setBusy(true);
        await watch.current?.askNow();
        setBusy(false);
      }}
    >
      {label}
    </Button>
  );
}
