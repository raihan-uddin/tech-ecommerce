"use client";

import { Button } from "@technova/ui";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";

/** How long after an answer without the order the page asks again. */
const EVERY_MS = 5000;
/** After this many tries only the button asks: an open tab does not ask for ever. */
const TRIES = 60;

/**
 * On the confirmation page while the placed order cannot be read (issue 2109): asks for the page
 * again by itself and with the button, until the backend answers and the details show.
 */
export function PlacedOrderRefresh({ label }: { label: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const tries = useRef(0);
  useEffect(() => {
    if (pending || tries.current >= TRIES) return;
    const timer = window.setTimeout(() => {
      tries.current++;
      start(() => router.refresh());
    }, EVERY_MS);
    return () => window.clearTimeout(timer);
  }, [pending, router]);
  return (
    <Button
      variant="secondary"
      size="lg"
      loading={pending}
      onClick={() => start(() => router.refresh())}
    >
      {label}
    </Button>
  );
}
