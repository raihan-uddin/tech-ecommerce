"use client";

import { useEffect, useState } from "react";

/** The time now, moving on every 30 s, for "Running" and "Ends in …" (issue 2391). */
export function useNow(every = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), every);
    return () => window.clearInterval(id);
  }, [every]);
  return now;
}
