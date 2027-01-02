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

let lastKey: { at: EventTarget; timeStamp: number } | null = null;

/**
 * For a button or switch that turns something on and off at once: whether this press is the rest
 * of a double one, which would undo the first when the answer was quick. The keyboard counts too:
 * Enter pressed twice, or held down. `at` is the button or switch.
 */
export function pressedTwice(press: Click, at: EventTarget): boolean {
  if (press.detail !== 0) return repeated(press);
  const { timeStamp } = press;
  const again = lastKey !== null && lastKey.at === at && timeStamp - lastKey.timeStamp < 400;
  lastKey = { at, timeStamp };
  return again;
}
