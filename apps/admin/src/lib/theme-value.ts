export type AdminTheme = { palette: string; appearance: "light" | "dark"; css: string };

/** Palette id and CSS come from the client config and the tokens build, never from a literal here. */
export function themeFrom(preset: string, appearance: string, css: string): AdminTheme {
  const palette = /^[a-z0-9-]+$/.test(preset) ? preset : "";
  return {
    palette,
    appearance: appearance === "dark" ? "dark" : "light",
    css: css.replace(/<\/style/gi, ""),
  };
}
