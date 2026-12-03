// Read-only Figma Plugin API export of the TechNova design-system tokens.
//
// Source: Figma file XlHxTqtXj2tf95Hhx6WPWV (Design System page 47:19608).
// Run with the Figma MCP `use_figma` tool (paste this file as `code`), or in a
// development plugin. The script never writes to the Figma file.
//
// Save the raw return value to a file and run
//   node packages/tokens/figma/save-export.mjs <raw-return.json>
// which checks the embedded hash and writes packages/tokens/figma/variables.json
// (2-space indent, trailing newline). Everything is sorted by name and carries
// no timestamp, so a re-run on an unchanged Figma file produces no git diff.
//
// Values are compact so the return fits the 48 KB use_figma limit: colours are
// hex strings (#RRGGBB, or #RRGGBBAA when alpha < 1), numbers/strings/booleans
// are raw, aliases are { alias: "<target variable name>", id: "<VariableID>" }.
//
// The return value also carries `fnv1a`, a 32-bit FNV-1a hash of
// JSON.stringify(export) (no whitespace). `save-export.mjs --check` re-verifies
// the committed file, proving it is exactly what Figma returned.
//
// Limits: effect, paint and grid styles are exported too (currently 0 of each
// in the file). Shadows, radii and spacing are not variables in Figma yet; see
// docs/design/design-system.md for the values measured from the frames.

const round = (n, p = 4) => Math.round(n * 10 ** p) / 10 ** p;
const hex2 = (n) => Math.round(n * 255).toString(16).padStart(2, '0').toUpperCase();
const toHex = (c) =>
  '#' + hex2(c.r) + hex2(c.g) + hex2(c.b) + (c.a !== undefined && c.a < 1 ? hex2(c.a) : '');
const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

const allVars = await figma.variables.getLocalVariablesAsync();
const varById = new Map(allVars.map((v) => [v.id, v]));

function encodeValue(type, value) {
  if (value && typeof value === 'object' && value.type === 'VARIABLE_ALIAS') {
    const target = varById.get(value.id);
    return { alias: target ? target.name : null, id: value.id };
  }
  if (type === 'COLOR') {
    const a = value.a === undefined ? 1 : value.a;
    return toHex({ ...value, a });
  }
  return value;
}

const collections = (await figma.variables.getLocalVariableCollectionsAsync()).sort(byName);
const outCollections = collections.map((c) => {
  const vars = c.variableIds.map((id) => varById.get(id)).filter(Boolean).sort(byName);
  return {
    id: c.id,
    name: c.name,
    defaultModeId: c.defaultModeId,
    modes: c.modes.map((m) => ({ modeId: m.modeId, name: m.name })),
    variables: vars.map((v) => ({
      id: v.id,
      name: v.name,
      type: v.resolvedType,
      description: v.description || '',
      scopes: [...v.scopes].sort(),
      valuesByMode: Object.fromEntries(
        c.modes.map((m) => [
          m.name,
          v.valuesByMode[m.modeId] === undefined ? null : encodeValue(v.resolvedType, v.valuesByMode[m.modeId]),
        ])
      ),
    })),
  };
});

const bound = (bv) => {
  const out = {};
  if (!bv) return out;
  const one = (x) => {
    const t = varById.get(x.id);
    return { alias: x.id, aliasName: t ? t.name : null };
  };
  for (const k of Object.keys(bv).sort()) out[k] = Array.isArray(bv[k]) ? bv[k].map(one) : one(bv[k]);
  return out;
};

const textStyles = (await figma.getLocalTextStylesAsync()).sort(byName).map((s) => ({
  id: s.id,
  name: s.name,
  description: s.description || '',
  fontFamily: s.fontName.family,
  fontStyle: s.fontName.style,
  fontSize: s.fontSize,
  lineHeight:
    s.lineHeight.unit === 'AUTO' ? { unit: 'AUTO' } : { unit: s.lineHeight.unit, value: round(s.lineHeight.value, 2) },
  letterSpacing: { unit: s.letterSpacing.unit, value: round(s.letterSpacing.value, 2) },
  paragraphSpacing: s.paragraphSpacing,
  textCase: s.textCase,
  textDecoration: s.textDecoration,
  boundVariables: bound(s.boundVariables),
}));

const effectStyles = (await figma.getLocalEffectStylesAsync()).sort(byName).map((s) => ({
  id: s.id,
  name: s.name,
  description: s.description || '',
  effects: s.effects.map((e) => ({
    type: e.type,
    visible: e.visible,
    radius: e.radius,
    ...(e.color ? { color: toHex(e.color) } : {}),
    ...(e.offset ? { offset: { x: e.offset.x, y: e.offset.y } } : {}),
    ...(e.spread !== undefined ? { spread: e.spread } : {}),
  })),
}));

const paintStyles = (await figma.getLocalPaintStylesAsync()).sort(byName).map((s) => ({
  id: s.id,
  name: s.name,
  paints: s.paints.map((p) =>
    p.type === 'SOLID'
      ? { type: p.type, hex: toHex({ ...p.color, a: p.opacity === undefined ? 1 : p.opacity }) }
      : { type: p.type }
  ),
}));

const gridStyles = (await figma.getLocalGridStylesAsync())
  .sort(byName)
  .map((s) => ({ id: s.id, name: s.name, layoutGrids: s.layoutGrids }));

const fnv1a = (str) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
};

const result = {
  format: 'technova/figma-variables-export@1',
  source: {
    fileKey: 'XlHxTqtXj2tf95Hhx6WPWV',
    designSystemPage: '47:19608',
    script: 'packages/tokens/figma/export-variables.js',
  },
  counts: {
    collections: outCollections.length,
    variables: outCollections.reduce((n, c) => n + c.variables.length, 0),
    textStyles: textStyles.length,
    effectStyles: effectStyles.length,
    paintStyles: paintStyles.length,
    gridStyles: gridStyles.length,
  },
  collections: outCollections,
  textStyles,
  effectStyles,
  paintStyles,
  gridStyles,
};

return { fnv1a: fnv1a(JSON.stringify(result)), ...result };
