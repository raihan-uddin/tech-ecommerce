#!/usr/bin/env node
// Save (or verify) the Figma variables export.
//
//   node packages/tokens/figma/save-export.mjs <raw-return.json>   save + verify
//   node packages/tokens/figma/save-export.mjs --check             verify only
//
// <raw-return.json> is the exact value returned by export-variables.js
// (the use_figma tool result). The script checks the embedded FNV-1a hash,
// so a truncated or hand-edited copy is rejected, then writes
// packages/tokens/figma/variables.json pretty-printed (2 spaces, trailing
// newline). Re-running on an unchanged Figma file produces no git diff.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const target = join(here, 'variables.json');

const fnv1a = (str) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
};

function verify(data, label) {
  const { fnv1a: expected, ...rest } = data;
  const actual = fnv1a(JSON.stringify(rest));
  if (!expected || expected !== actual) {
    console.error(`${label}: hash mismatch (embedded ${expected}, computed ${actual})`);
    process.exit(1);
  }
  const vars = rest.collections.reduce((n, c) => n + c.variables.length, 0);
  if (vars !== rest.counts.variables) {
    console.error(`${label}: variable count ${vars} does not match counts.variables ${rest.counts.variables}`);
    process.exit(1);
  }
  console.log(`${label}: OK (fnv1a ${actual}, ${rest.counts.collections} collections, ${vars} variables, ${rest.counts.textStyles} text styles, ${rest.counts.effectStyles} effect styles)`);
}

const arg = process.argv[2];
if (!arg) {
  console.error('usage: save-export.mjs <raw-return.json> | --check');
  process.exit(2);
}
if (arg === '--check') {
  verify(JSON.parse(readFileSync(target, 'utf8')), 'variables.json');
} else {
  const data = JSON.parse(readFileSync(arg, 'utf8'));
  verify(data, arg);
  writeFileSync(target, JSON.stringify(data, null, 2) + '\n');
  console.log(`wrote ${target}`);
}
