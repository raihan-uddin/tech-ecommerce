"use client";

import { useEffect, useState } from "react";

/** `value` a moment (`ms`) after it stopped changing: a search or a check waits for typing to stop. */
export function useSettled<V>(value: V, ms = 500): V {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return settled;
}
