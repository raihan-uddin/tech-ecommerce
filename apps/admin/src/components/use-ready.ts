"use client";

import { useSyncExternalStore } from "react";

const never = () => () => {};

/** False in the HTML the server sends, true once this page's script runs. */
export function useReady(): boolean {
  return useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
}
