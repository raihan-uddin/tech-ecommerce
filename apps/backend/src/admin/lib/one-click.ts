/** What is read of a mouse or touch click; React's event and the browser's both have it. */
type Click = Pick<MouseEvent, "detail" | "timeStamp" | "clientX" | "clientY">;

/**
 * Tells of each click whether it is the rest of a double-click. The browser counts quick clicks at
 * one spot in `detail`, also when the button there is another one; the keyboard gives 0, a click by
 * itself 1. Some browsers say 1 for both taps of a finger, so time and place are compared too.
 */
export function repeats() {
  let last: Click | null = null;
  return ({ detail, timeStamp, clientX, clientY }: Click): boolean => {
    if (detail === 0) return false;
    const near =
      last !== null &&
      timeStamp - last.timeStamp < 400 &&
      Math.hypot(clientX - last.clientX, clientY - last.clientY) < 20;
    last = { detail, timeStamp, clientX, clientY };
    return detail > 1 || near;
  };
}

const repeated = repeats();

/**
 * `onClick` of a button that acts at once on something that can leave its place (issue 2499): the
 * second click of a double-click is ignored. By then the row is gone and the next one is under the
 * pointer, with its button enabled.
 *
 * Not for buttons that are meant to be clicked fast: "+", arrows, paging.
 */
export const oneClick = (act: () => void) => (click: Click) => {
  if (!repeated(click)) act();
};
