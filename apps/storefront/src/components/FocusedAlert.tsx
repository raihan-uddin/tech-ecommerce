"use client";

import { Alert, type AlertProps } from "@technova/ui";
import { useEffect, useRef } from "react";

/**
 * An alert that takes focus when it appears, and again whenever `answer` changes (the same refusal
 * twice): keyboard users go on from the message, and a screen reader reads it (issue 230).
 */
export function FocusedAlert({ answer, ...alert }: AlertProps & { answer?: unknown }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), [answer]);
  return (
    <div
      ref={ref}
      role={alert.variant === "success" ? "status" : "alert"}
      tabIndex={-1}
      className="rounded-lg outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
    >
      <Alert {...alert} />
    </div>
  );
}
