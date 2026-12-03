// #54 CI check: every key in en.json exists in bn.json and the other way round, nothing is empty,
// and ICU placeholders match. Keys used in code are checked by `pnpm typecheck` (src/global.d.ts).
import { describe, expect, it } from "vitest";
import bn from "../messages/bn.json" with { type: "json" };
import en from "../messages/en.json" with { type: "json" };

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") out.set(key, v);
    else for (const [kk, vv] of flatten(v, key)) out.set(kk, vv);
  }
  return out;
}

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)/g)].map((m) => m[1]).sort();

const enMap = flatten(en);
const bnMap = flatten(bn);

describe("message catalogues", () => {
  it("bn has every en key and no extra keys", () => {
    expect([...bnMap.keys()].sort()).toEqual([...enMap.keys()].sort());
  });

  it("no message is empty", () => {
    for (const [key, value] of [...enMap, ...bnMap]) expect(value.trim(), key).not.toBe("");
  });

  it("placeholders match between locales", () => {
    for (const [key, value] of enMap) {
      expect(placeholders(bnMap.get(key) ?? ""), key).toEqual(placeholders(value));
    }
  });

  it("bn strings use Latin digits (owner decision)", () => {
    for (const [key, value] of bnMap) expect(value, key).not.toMatch(/[০-৯]/);
  });
});
