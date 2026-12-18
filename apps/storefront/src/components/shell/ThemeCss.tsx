import { Children, cloneElement, type ReactElement, type ReactNode } from "react";
import { APPEARANCE_SCRIPT } from "../../lib/appearance.ts";
import { headingFontCss, type SiteTheme } from "../../lib/theme.ts";

/**
 * The children of <html>: `body`, plus what Theme & Layout switched on (issue 353): the CSS of a
 * non-default palette and of a heading font other than Inter (React moves the style into
 * <head>), and for shopper dark mode
 * the script that applies a saved light / dark choice before paint and runs the switch. With
 * neither, the result is `body` itself, so the default page is the same element tree as before,
 * down to the ids React generates. A function, not a component, for that reason.
 */
export function withTheme(
  theme: SiteTheme,
  body: ReactElement<{ children?: ReactNode }>,
): ReactElement {
  const darkMode = theme.flags.shopper_dark_mode;
  const css = theme.css + headingFontCss(theme.headingFont);
  if (!css && !darkMode) return body;
  return (
    <>
      {css ? (
        <style href="tn-theme" precedence="high">
          {css}
        </style>
      ) : null}
      {darkMode
        ? cloneElement(
            body,
            undefined,
            <script key="appearance" dangerouslySetInnerHTML={{ __html: APPEARANCE_SCRIPT }} />,
            ...Children.toArray(body.props.children),
          )
        : body}
    </>
  );
}

/**
 * <html> attributes for the appearance: "system" (dark follows the device) once the shop allows
 * dark mode, and the saved choice may then differ from the server's value, which React must not
 * report. Without the flag: the build-time appearance and no extra attribute.
 */
export function appearanceProps(theme: SiteTheme, fallback: string) {
  return theme.flags.shopper_dark_mode
    ? { "data-appearance": "system", suppressHydrationWarning: true }
    : { "data-appearance": fallback };
}
