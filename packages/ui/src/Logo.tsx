import type { ImgHTMLAttributes } from "react";
import { cx } from "./cx.ts";

/** One logo file, as listed in clients/<id>/brand/logos.json (issue 8). */
export interface LogoAsset {
  src: string;
  width: number;
  height: number;
}

/** Logo options from the Figma logo kits (17:5188): A one-line, B small, C compact two-line, D icon only. */
export type LogoOption = "A" | "B" | "C" | "D";

export interface LogoSet {
  light: LogoAsset;
  /** Version for dark surfaces (dark header bar, dark mode). Falls back to `light`. */
  dark?: LogoAsset;
}

/** Shape of clients/<id>/brand/logos.json. */
export interface LogoManifest {
  default: LogoOption;
  options: Record<LogoOption, { label: string; light: LogoAsset; dark: LogoAsset }>;
  favicon: string;
}

/**
 * Pick one option from a client's logos.json and prefix the file names with
 * the URL the app serves clients/<id>/brand/ from (e.g. "/brand/").
 */
export function logoSetFrom(
  manifest: LogoManifest,
  baseUrl: string,
  option: LogoOption = manifest.default,
): LogoSet {
  const o = manifest.options[option];
  const at = (a: LogoAsset): LogoAsset => ({ ...a, src: `${baseUrl}${a.src}` });
  return { light: at(o.light), dark: at(o.dark) };
}

export interface LogoProps extends Omit<
  ImgHTMLAttributes<HTMLImageElement>,
  "src" | "width" | "height" | "alt"
> {
  /** The client's logo files for one option. The app reads them from clients/<id>/ (never hard-coded here). */
  logo: LogoSet;
  /** Business name from the admin business settings (issue 367); used as alt text. */
  name: string;
  /** Surface the logo sits on. */
  surface?: "light" | "dark";
  /** Rendered height in px; width follows the file's aspect ratio. */
  height?: number;
}

/**
 * Client logo. Server component: a plain <img> with explicit width/height so
 * it causes no layout shift. Wrap it in a link to "/" where needed.
 */
export function Logo({ logo, name, surface = "light", height, className, ...rest }: LogoProps) {
  const asset = surface === "dark" ? (logo.dark ?? logo.light) : logo.light;
  const h = height ?? asset.height;
  const w = Math.round((asset.width / asset.height) * h);
  return (
    <img
      src={asset.src}
      width={w}
      height={h}
      alt={name}
      decoding="async"
      className={cx("block h-auto max-w-full", className)}
      {...rest}
    />
  );
}
