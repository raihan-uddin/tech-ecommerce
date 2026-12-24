import { useEffect } from "react";

/** The offset of the last page that has rows when `offset` is past the end, else `offset`. */
export function reachableOffset(offset: number, count: number, page: number): number {
  return offset > 0 && offset >= count ? Math.max(0, Math.ceil(count / page) - 1) * page : offset;
}

/**
 * Goes back to the last page that has rows when a list got shorter than the page shown (its last
 * row was finished or removed). `count` is undefined until the list has loaded.
 */
export function useReachablePage(
  offset: number,
  count: number | undefined,
  page: number,
  goTo: (offset: number) => void,
) {
  const to = count === undefined ? offset : reachableOffset(offset, count, page);
  useEffect(() => {
    if (to !== offset) goTo(to);
  }, [to, offset, goTo]);
}
