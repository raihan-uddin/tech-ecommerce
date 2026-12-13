// Loads the Figma export and the theme definitions and resolves every
// semantic colour for every theme x appearance. Build-time only (uses fs).
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { mix, withAlpha, parseHex, toHex } from "./color.ts";
import { isDisplayFont, type DisplayFontKey } from "./fonts.ts";
import { COLOR_TOKENS, type Appearance, type Source } from "./semantic.ts";

const PKG = new URL("../", import.meta.url);
export const PATHS = {
  figma: fileURLToPath(new URL("figma/variables.json", PKG)),
  templates: fileURLToPath(new URL("themes/templates.json", PKG)),
  clients: process.env.TN_CLIENTS_DIR ?? fileURLToPath(new URL("../../clients/", PKG)),
};

type FigmaValue = string | number | boolean | { alias: string; id: string } | null;
interface FigmaVariable {
  id: string;
  name: string;
  type: string;
  valuesByMode: Record<string, FigmaValue>;
}
interface FigmaCollection {
  id: string;
  name: string;
  modes: { modeId: string; name: string }[];
  variables: FigmaVariable[];
}
export interface FigmaTextStyle {
  name: string;
  fontFamily: string;
  fontStyle: string;
  fontSize: number;
  lineHeight: { unit: string; value?: number };
}
export interface FigmaExport {
  fnv1a: string;
  collections: FigmaCollection[];
  textStyles: FigmaTextStyle[];
}

export interface ThemeDef {
  id: string;
  label: string;
  figmaMode: string;
  /** client theme file it came from, or "template" */
  source: string;
  /** display font for headings (--tn-font-display); omitted = Inter, the body font */
  displayFont?: DisplayFontKey;
  overrides?: Partial<Record<Appearance, Record<string, string>>>;
  notes?: string;
}

export interface ResolvedTheme extends ThemeDef {
  colors: Record<Appearance, Record<string, string>>;
}

export function loadFigma(path = PATHS.figma): FigmaExport {
  return JSON.parse(readFileSync(path, "utf8")) as FigmaExport;
}

interface ThemeFile {
  themes: Omit<ThemeDef, "source">[];
}

export function loadThemeDefs(): ThemeDef[] {
  const defs: ThemeDef[] = [];
  const read = (file: string, source: string) => {
    const data = JSON.parse(readFileSync(file, "utf8")) as ThemeFile;
    for (const t of data.themes) {
      if (t.displayFont !== undefined && !isDisplayFont(t.displayFont))
        throw new Error(`theme ${t.id}: unknown displayFont "${t.displayFont}" (${file})`);
      defs.push({ ...t, source });
    }
  };
  if (existsSync(PATHS.clients)) {
    for (const dir of readdirSync(PATHS.clients, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort()) {
      const file = `${PATHS.clients}/${dir}/theme.json`;
      if (existsSync(file)) read(file, `clients/${dir}/theme.json`);
    }
  }
  read(PATHS.templates, "packages/tokens/themes/templates.json");
  return defs;
}

const APPEARANCE_MODE: Record<Appearance, string> = { light: "Light", dark: "Dark" };

export function createResolver(figma: FigmaExport) {
  const theme = figma.collections.find((c) => c.name === "Theme Colors");
  const appearance = figma.collections.find((c) => c.name === "Appearance");
  if (!theme || !appearance) throw new Error('figma export lacks "Theme Colors" or "Appearance"');
  const byName = new Map<string, { col: FigmaCollection; v: FigmaVariable }>();
  for (const col of figma.collections)
    for (const v of col.variables) byName.set(v.name, { col, v });

  function figmaColor(name: string, mode: string, app: Appearance, depth = 0): string {
    if (depth > 10) throw new Error(`alias loop at ${name}`);
    const hit = byName.get(name);
    if (!hit) throw new Error(`Figma variable not found: ${name}`);
    const modeName = hit.col === theme ? mode : APPEARANCE_MODE[app];
    const val = hit.v.valuesByMode[modeName];
    if (val === undefined || val === null)
      throw new Error(`no value for ${name} in mode ${modeName}`);
    if (typeof val === "object") return figmaColor(val.alias, mode, app, depth + 1);
    if (typeof val !== "string") throw new Error(`${name} is not a colour`);
    return toHex(parseHex(val));
  }

  function resolveTheme(def: ThemeDef): ResolvedTheme {
    if (!theme!.modes.some((m) => m.name === def.figmaMode))
      throw new Error(`theme ${def.id}: Figma mode "${def.figmaMode}" not found`);
    const colors = { light: {}, dark: {} } as Record<Appearance, Record<string, string>>;
    for (const app of ["light", "dark"] as const) {
      const out = colors[app];
      const overrides = def.overrides?.[app] ?? {};
      for (const key of Object.keys(overrides)) {
        if (!COLOR_TOKENS.some((t) => t.name === key))
          throw new Error(`theme ${def.id}: override for unknown token ${key}`);
      }
      const resolving = new Set<string>();
      const get = (name: string): string => {
        if (out[name]) return out[name];
        if (resolving.has(name)) throw new Error(`token cycle at ${name}`);
        resolving.add(name);
        const tok = COLOR_TOKENS.find((t) => t.name === name);
        if (!tok) throw new Error(`unknown token ${name}`);
        const src: Source = "light" in tok.source ? tok.source[app] : tok.source;
        let v: string;
        if (overrides[name]) v = toHex(parseHex(overrides[name]));
        else if ("figma" in src) v = figmaColor(src.figma, def.figmaMode, app);
        else if ("ref" in src) v = get(src.ref);
        else if ("value" in src) v = toHex(parseHex(src.value));
        else if ("mix" in src) v = mix(get(src.mix.of), get(src.mix.over), src.mix.amount);
        else v = withAlpha(get(src.alpha.of), src.alpha.amount);
        out[name] = v;
        return v;
      };
      for (const tok of COLOR_TOKENS) get(tok.name);
      // keep token order stable
      colors[app] = Object.fromEntries(COLOR_TOKENS.map((t) => [t.name, out[t.name]!]));
    }
    return { ...def, colors };
  }

  return { themeModes: theme.modes.map((m) => m.name), figmaColor, resolveTheme };
}

/**
 * Figma modes no theme definition maps to. Not an error: one installation
 * ships one client, so a checkout may lack the other clients' theme files.
 */
export function unmappedModes(figma: FigmaExport, defs: ThemeDef[]): string[] {
  const mapped = new Set(defs.map((d) => d.figmaMode));
  return createResolver(figma).themeModes.filter((m) => !mapped.has(m));
}

/** Resolve the given theme definitions; fails on bad or duplicate ids and unknown Figma modes. */
export function resolveAll(figma = loadFigma(), defs = loadThemeDefs()): ResolvedTheme[] {
  const r = createResolver(figma);
  const ids = new Set<string>();
  for (const d of defs) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(d.id))
      throw new Error(`theme id "${d.id}" must be kebab-case`);
    if (ids.has(d.id)) throw new Error(`duplicate theme id ${d.id}`);
    ids.add(d.id);
  }
  return defs.map((d) => r.resolveTheme(d));
}

/**
 * Themes one installation ships: the themes in clients/<client>/theme.json.
 * Template themes only when asked (Storybook / theme showcase). Without a
 * client (local dev, Storybook) every defined theme is returned.
 */
export function selectThemeDefs(
  defs: ThemeDef[],
  opts: { client?: string | undefined; includeTemplates?: boolean } = {},
): ThemeDef[] {
  const isTemplate = (d: ThemeDef) => !d.source.startsWith("clients/");
  if (!opts.client) return defs;
  const own = defs.filter((d) => d.source === `clients/${opts.client}/theme.json`);
  if (!own.length)
    throw new Error(
      `CLIENT=${opts.client}: clients/${opts.client}/theme.json is missing or defines no themes`,
    );
  return [...own, ...(opts.includeTemplates ? defs.filter(isTemplate) : [])];
}
