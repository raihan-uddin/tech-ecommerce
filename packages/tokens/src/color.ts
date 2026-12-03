// Colour maths used by the build, the contrast check and (later) the admin
// Theme & Layout screen. Pure functions, no dependencies.

export type Rgba = { r: number; g: number; b: number; a: number };

/** Parse #RGB, #RRGGBB or #RRGGBBAA (case-insensitive). */
export function parseHex(hex: string): Rgba {
  const h = hex.trim().replace(/^#/, "");
  const full =
    h.length === 3
      ? h
          .split("")
          .map((c) => c + c)
          .join("")
      : h;
  if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(full)) throw new Error(`not a hex colour: ${hex}`);
  const n = (i: number) => parseInt(full.slice(i, i + 2), 16);
  return { r: n(0), g: n(2), b: n(4), a: full.length === 8 ? n(6) / 255 : 1 };
}

const h2 = (n: number) =>
  Math.round(Math.min(255, Math.max(0, n)))
    .toString(16)
    .padStart(2, "0")
    .toUpperCase();

export function toHex({ r, g, b, a }: Rgba): string {
  return "#" + h2(r) + h2(g) + h2(b) + (a < 1 ? h2(a * 255) : "");
}

/** Mix `fg` over `bg` with weight `amount` (0..1) of fg, in sRGB. Result is opaque if bg is. */
export function mix(fg: string, bg: string, amount: number): string {
  const f = parseHex(fg);
  const b = parseHex(bg);
  const t = amount * f.a;
  return toHex({
    r: f.r * t + b.r * (1 - t),
    g: f.g * t + b.g * (1 - t),
    b: f.b * t + b.b * (1 - t),
    a: b.a,
  });
}

/** Same colour with a new alpha (0..1). */
export function withAlpha(hex: string, alpha: number): string {
  return toHex({ ...parseHex(hex), a: alpha });
}

const lin = (c: number) => {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

export function luminance(hex: string): number {
  const { r, g, b } = parseHex(hex);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/**
 * WCAG 2.x contrast ratio. A translucent foreground is composited over the
 * background first; the background must be opaque.
 */
export function contrastRatio(fg: string, bg: string): number {
  const f = parseHex(fg).a < 1 ? mix(fg, bg, 1) : fg;
  const [hi, lo] = [luminance(f), luminance(bg)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Move `fg` towards white (on dark backgrounds) or black (on light ones) in
 * 1% steps until it reaches `min` against every background. Used to propose
 * contrast fixes; the build itself only uses explicit values.
 */
export function ensureContrast(fg: string, backgrounds: string[], min = 4.5): string {
  const darkBg = backgrounds.every((b) => luminance(b) < 0.18);
  const target = darkBg ? "#FFFFFF" : "#000000";
  for (let i = 0; i <= 100; i++) {
    const c = mix(target, fg, i / 100);
    if (backgrounds.every((b) => contrastRatio(c, b) >= min)) return c;
  }
  return target;
}
