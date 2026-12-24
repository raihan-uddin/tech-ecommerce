"use client";

import { useEffect, useEffectEvent, useRef } from "react";
import { answered, takeEarlyTap } from "../lib/early-tap.ts";

/**
 * Props for a button that must also answer a tap made before React was ready (lib/early-tap.ts):
 * `<Button {...useEarlyTap(open)}>`. Without JavaScript the button does nothing.
 */
export function useEarlyTap(onTap: () => void) {
  const ref = useRef<HTMLButtonElement>(null);
  const tap = useEffectEvent(onTap);
  useEffect(() => {
    // After the event that may have made the button ready: then React answers the tap itself.
    const timer = setTimeout(() => {
      if (takeEarlyTap(ref.current)) tap();
    });
    return () => clearTimeout(timer);
  }, []);
  return {
    ref,
    "data-early": "tap",
    onClick: () => {
      answered();
      onTap();
    },
  } as const;
}
