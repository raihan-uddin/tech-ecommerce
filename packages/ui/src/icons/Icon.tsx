import type { SVGProps } from "react";
import { cx } from "../cx.ts";

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, "children"> {
  /** Pixel size (the design grid is 24). 12, 13, 14 and 26 are the master header's sizes (45:16722), 22 the footer strip's (3:157), 28 the home trust strip's (198:93), 36 the mega menu promo tile's (252:44961), 44 the order confirmation's check (252:47192), 56 the empty cart's (252:45420). */
  size?: 12 | 13 | 14 | 16 | 18 | 20 | 22 | 24 | 26 | 28 | 36 | 44 | 56;
  /** Accessible name. Without it the icon is decorative (aria-hidden). */
  title?: string;
}

/** Icons inherit the text colour (stroke = currentColor). */
export function createIcon(name: string, paths: readonly string[]) {
  function Icon({ size = 24, title, className, ...rest }: IconProps) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={cx("shrink-0", className)}
        data-icon={name}
        {...(title
          ? { role: "img", "aria-label": title }
          : { "aria-hidden": true, focusable: false })}
        {...rest}
      >
        {title ? <title>{title}</title> : null}
        {paths.map((d) => (
          <path key={d} d={d} />
        ))}
      </svg>
    );
  }
  Icon.displayName = `Icon(${name})`;
  return Icon;
}
