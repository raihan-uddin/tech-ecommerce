import type { ReactElement } from "react";

/**
 * The children of <html>: `body`, plus the Theme & Layout CSS when the shop published a
 * non-default palette or preset (issue 353). React moves the style into <head>. With no CSS the
 * result is `body` itself, so the default page is the same element tree as before, down to the
 * ids React generates. A function, not a component, for that reason.
 */
export function withThemeCss(css: string, body: ReactElement): ReactElement {
  if (!css) return body;
  return (
    <>
      <style href="tn-theme" precedence="high">
        {css}
      </style>
      {body}
    </>
  );
}
