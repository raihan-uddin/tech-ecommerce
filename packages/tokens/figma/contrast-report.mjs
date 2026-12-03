#!/usr/bin/env node
// WCAG 2.x contrast report straight from the Figma export (variables.json).
// No dependencies. Prints a Markdown table of every checked pair for every
// Theme Colors mode x Appearance mode, and exits 1 if a required pair fails.
//
//   node packages/tokens/figma/contrast-report.mjs            all pairs
//   node packages/tokens/figma/contrast-report.mjs --failures only failures
//
// This is the reference for the CI contrast check (#41); the real check will
// live in packages/tokens once the package exists and reuse these pairs.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const data = JSON.parse(readFileSync(join(here, 'variables.json'), 'utf8'));
const theme = data.collections.find((c) => c.name === 'Theme Colors');
const appearance = data.collections.find((c) => c.name === 'Appearance');
const byName = new Map();
for (const c of data.collections) for (const v of c.variables) byName.set(v.name, { c, v });

// Resolve a Theme Colors / Appearance variable to a hex for (theme mode, appearance mode).
function resolve(name, themeMode, appMode, depth = 0) {
  if (depth > 8) throw new Error(`alias loop at ${name}`);
  const hit = byName.get(name);
  if (!hit) throw new Error(`unknown variable ${name}`);
  const mode = hit.c === theme ? themeMode : appMode;
  const val = hit.v.valuesByMode[mode];
  if (val && typeof val === 'object' && 'alias' in val) return resolve(val.alias, themeMode, appMode, depth + 1);
  return val;
}

const lin = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lum = (hex) => {
  const n = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => lin(parseInt(n.slice(i, i + 2), 16) / 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

// [foreground, background, minimum, what it is]
// 4.5 = body text (AA), 3 = large/bold text >= 18.66px bold or 24px, or UI/non-text (1.4.11).
export const PAIRS = [
  ['text/primary', 'surface/page', 4.5, 'body text on page'],
  ['text/primary', 'surface/card', 4.5, 'body text on card'],
  ['text/secondary', 'surface/card', 4.5, 'secondary text on card'],
  ['text/secondary', 'surface/page', 4.5, 'secondary text on page'],
  ['text/muted', 'surface/card', 4.5, 'muted text (captions, EMI, specs) on card'],
  ['text/muted', 'surface/page', 4.5, 'muted text on page'],
  ['brand/primary-text', 'surface/card', 4.5, 'links / prices on card'],
  ['brand/primary-text', 'surface/page', 4.5, 'links on page'],
  ['brand/primary-text', 'brand/primary-soft', 4.5, 'chip text on primary-soft'],
  ['brand/accent-text', 'surface/card', 4.5, 'accent text on card'],
  ['brand/accent-text', 'brand/accent-soft', 4.5, 'chip text on accent-soft'],
  ['brand/on-primary', 'brand/primary', 4.5, 'primary button label'],
  ['brand/on-accent', 'brand/accent', 4.5, 'accent (buy) button label'],
  ['brand/on-highlight', 'brand/highlight', 4.5, 'highlight badge/CTA label'],
  ['text/inverse', 'brand/primary-dark', 4.5, 'header bar text'],
  ['brand/highlight', 'brand/primary-dark', 3, 'highlight CTA on header bar (non-text)'],
  ['text/inverse', 'surface/dark', 4.5, 'footer text'],
  ['text/inverse', 'surface/dark-2', 4.5, 'footer bottom row text'],
  ['status/success', 'surface/card', 4.5, 'stock "In stock" text (12px)'],
  ['status/warning', 'surface/card', 4.5, 'stock "Only n left / Expected" text (12px)'],
  ['status/danger', 'surface/card', 4.5, 'stock "Out of stock" / errors text'],
  ['text/inverse', 'status/success', 4.5, 'white label on success badge'],
  ['text/inverse', 'status/danger', 4.5, 'white label on discount/danger badge'],
  ['brand/primary', 'surface/card', 3, 'primary button / focus ring vs card (non-text)'],
  ['border/strong', 'surface/card', 3, 'input border vs card (non-text 1.4.11)'],
];

const failuresOnly = process.argv.includes('--failures');
const rows = [];
let failed = 0;
for (const tm of theme.modes) {
  for (const am of appearance.modes) {
    for (const [fg, bg, min, what] of PAIRS) {
      const f = resolve(fg, tm.name, am.name);
      const b = resolve(bg, tm.name, am.name);
      const r = ratio(f, b);
      const ok = r >= min;
      if (!ok) failed++;
      if (!failuresOnly || !ok) rows.push(`| ${tm.name} | ${am.name} | ${fg} ${f} | ${bg} ${b} | ${r.toFixed(2)} | ${min} | ${ok ? 'pass' : '**FAIL**'} | ${what} |`);
    }
  }
}
console.log('| Theme | Appearance | Foreground | Background | Ratio | Min | Result | Use |');
console.log('|---|---|---|---|---|---|---|---|');
console.log(rows.join('\n'));
console.log(`\n${failed} failing pair(s) of ${theme.modes.length * appearance.modes.length * PAIRS.length}`);
process.exit(failed ? 1 : 0);
