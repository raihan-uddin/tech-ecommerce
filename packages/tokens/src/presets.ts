// Theme & Layout presets (issue 361): the curated card and heading choices a shop may switch in
// admin, as overrides of the tokens in base.css. The first entry of each list is what base.css
// already says, so the default choice produces no CSS at all.
import type { RADIUS } from "./scales.ts";

/** Card corner → step of the radius scale (`--tn-radius-card` is `xl` in base.css). */
export const CARD_RADIUS_PRESETS = {
  rounded: "xl",
  sharp: "md",
  soft: "2xl",
} as const satisfies Record<string, keyof typeof RADIUS>;

/** Card style → `--tn-shadow-card` (null = keep the token). */
export const CARD_STYLE_PRESETS = { elevated: null, flat: "none" } as const;

/** Heading font → family in fonts.css (null = Inter, the body font). */
export const HEADING_FONT_PRESETS = {
  inter: null,
  poppins: "Poppins",
  montserrat: "Montserrat",
} as const;

export interface Presets {
  radius: keyof typeof CARD_RADIUS_PRESETS;
  cardStyle: keyof typeof CARD_STYLE_PRESETS;
  headingFont: keyof typeof HEADING_FONT_PRESETS;
}

/**
 * CSS for the chosen presets, or "" when every choice is the default. `html[data-theme]` outranks
 * the `:root` rule of base.css wherever the style tag lands. Headings take the display font only
 * when one is chosen, so its file is requested only then.
 */
export function presetCss({ radius, cardStyle, headingFont }: Presets): string {
  const vars: string[] = [];
  if (CARD_RADIUS_PRESETS[radius] !== CARD_RADIUS_PRESETS.rounded)
    vars.push(`--tn-radius-card:var(--tn-radius-${CARD_RADIUS_PRESETS[radius]})`);
  const shadow = CARD_STYLE_PRESETS[cardStyle];
  if (shadow) vars.push(`--tn-shadow-card:${shadow}`);
  const family = HEADING_FONT_PRESETS[headingFont];
  if (family) vars.push(`--tn-font-display:"${family}",var(--tn-font-sans)`);
  if (!vars.length) return "";
  return (
    `html[data-theme]{${vars.join(";")}}` +
    (family ? "h1,h2,h3,h4{font-family:var(--tn-font-display)}" : "")
  );
}
