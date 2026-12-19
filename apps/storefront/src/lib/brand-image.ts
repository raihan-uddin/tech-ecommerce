import "server-only";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import tokens from "@technova/tokens/tokens.json" with { type: "json" };
import { site } from "./site.ts";

// Build-time sources for the generated apple-touch icon and OG image (no PNGs in git):
// clients/<id>/brand/ is copied to public/brand/ by scripts/copy-brand.ts before dev/build.

/** A file from public/brand/ as a data URL for <img> inside ImageResponse. */
export function brandDataUrl(file: string): string {
  const svg = readFileSync(join(process.cwd(), "public", "brand", file));
  return `data:image/svg+xml;base64,${svg.toString("base64")}`;
}

type Color = "brand-primary" | "brand-primary-dark" | "surface-card" | "surface-page";

type Appearance = "light" | "dark";

const THEMES = tokens.themes as {
  id: string;
  colors: Record<Appearance, Record<string, string>>;
}[];

/**
 * A colour of one of the client's palettes (light unless asked), from @technova/tokens (never a
 * copied hex). `palette` is the published one (issue 1448); a palette this build does not have
 * gives the client's default palette.
 */
export function themeColor(
  name: Color,
  appearance: Appearance = "light",
  palette: string = site.theme,
): string {
  const theme = THEMES.find((t) => t.id === palette) ?? THEMES.find((t) => t.id === site.theme);
  const value = theme?.colors[appearance][name];
  if (!value) throw new Error(`token ${name} missing for theme ${theme?.id ?? site.theme}`);
  return value;
}
