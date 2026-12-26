/**
 * The last child of a `data-whole` row. On a slow connection the browser paints a page that is
 * still arriving, and a row that gets its next piece moves the ones already there. globals.css
 * keeps a `data-whole` element invisible (its place is kept) until this mark is there: it then
 * shows complete. CSS only, so it works without JavaScript; after 3 seconds it shows as it is.
 */
export const WholeEnd = () => <i data-whole-end hidden />;
