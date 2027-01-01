/**
 * `onClick` of a button that acts at once on something that can leave its place (issue 2499): the
 * second click of a double-click is ignored. By then the row is gone and the next one is under the
 * pointer, with its button enabled. The browser counts quick clicks at one spot in `detail`, also
 * when the button there is another one; the keyboard gives 0, a click by itself 1.
 *
 * Not for buttons that are meant to be clicked fast: "+", arrows, paging.
 */
export const oneClick = (act: () => void) => (click: { detail: number }) => {
  if (click.detail <= 1) act();
};
