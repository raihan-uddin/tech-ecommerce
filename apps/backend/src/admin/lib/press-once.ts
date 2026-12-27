/**
 * One press of a button that sends something (issue 2096). A second press while the first is
 * still being sent is ignored: returns false and sends nothing. `busy` is a `useRef(false)` of the
 * screen. The button's loading state cannot do this: it is drawn at React's next render, so two
 * presses in the same moment both get past it.
 */
export function pressOnce(busy: { current: boolean }, send: () => Promise<unknown>): boolean {
  if (busy.current) return false;
  busy.current = true;
  const free = () => {
    busy.current = false;
  };
  // What went wrong is shown by the caller's own error handling.
  void send().then(free, free);
  return true;
}
