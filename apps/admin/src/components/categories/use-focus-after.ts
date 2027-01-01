import { useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

/**
 * A row moved or went away with a save, and what had the focus in it with it. Put the ids to look
 * for in the ref once the list is read again: the first that is there gets the focus.
 *
 * Not before `ready` (nothing is being saved, no window is open: behind one nothing takes the
 * focus), and not before the page shows the list that was read: `shown` is that answer as it is
 * drawn. The saved state can be drawn before the new list, and the row is then made anew.
 */
export function useFocusAfter(queryKey: QueryKey, shown: unknown, ready: boolean) {
  const qc = useQueryClient();
  const ids = useRef<string[]>([]);
  // After every draw: which one of them brings the last missing part is not fixed.
  useEffect(() => {
    if (!ids.current.length || !ready || qc.getQueryData(queryKey) !== shown) return;
    const found = ids.current.map((id) => document.getElementById(id)).find((el) => el !== null);
    ids.current = [];
    found?.focus();
  });
  return ids;
}
