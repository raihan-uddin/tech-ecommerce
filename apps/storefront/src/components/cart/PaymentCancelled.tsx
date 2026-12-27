"use client";

import { useEffect } from "react";
import { FocusedAlert } from "../FocusedAlert.tsx";

/**
 * "The payment is cancelled", once: `?payment=…` leaves the address, so a reload or a
 * bookmark does not say it again (issue 1887).
 */
export function PaymentCancelled({
  text,
  variant = "success",
}: {
  text: string;
  variant?: "success" | "warning";
}) {
  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.delete("payment");
    const clean = url.pathname + url.search + url.hash;
    window.history.replaceState(window.history.state, "", clean);
    // For Next's router too, once this commit's effects have run (as in ConfirmEmailForm).
    queueMicrotask(() => window.history.replaceState(null, "", clean));
  }, []);
  return <FocusedAlert variant={variant}>{text}</FocusedAlert>;
}
