/**
 * Which location each order line comes from (issue 1775). One line is one parcel, so it comes
 * from ONE location: a set only from a location that has all its parts. Different lines may come
 * from different locations.
 */
/** What one line takes: part (inventory item id) → quantity. */
export type Needs = ReadonlyMap<string, number>;
/** What is free: location id → part → quantity. */
export type Free = ReadonlyMap<string, ReadonlyMap<string, number>>;

/**
 * More tries than any real cart needs (a few lines share a part, a shop has a few locations).
 * Past it the lines are placed one after the other, largest first.
 */
const MAX_TRIES = 10_000;

const total = (n: Needs) => [...n.values()].reduce((a, b) => a + b, 0);

/** The lines that share a part, directly or through another line, as lists of line numbers. */
function groups(lines: readonly Needs[]): number[][] {
  const byPart = new Map<string, number[]>();
  let out: number[][] = [];
  lines.forEach((line, i) => {
    const joined = new Set([...line.keys()].flatMap((p) => byPart.get(p) ?? []));
    const group = [...out.filter((g) => joined.has(g[0]!)).flat(), i];
    out = [...out.filter((g) => !joined.has(g[0]!)), group];
    for (const j of group) for (const p of lines[j]!.keys()) byPart.set(p, group.slice(0, 1));
  });
  return out;
}

type Options = {
  /** Where a line is reserved already: it stays there when that works for all lines. */
  prefer?: readonly (string | null | undefined)[];
  /** Lines that get theirs before the others when not everything fits. */
  first?: readonly boolean[];
};

/**
 * `placed`: a location for every line, or null for a line that fits nowhere once the others are
 * placed. `left`: what is still free after the placed ones.
 */
export function placeLines(lines: readonly Needs[], free: Free, { prefer, first }: Options = {}) {
  const left = new Map([...free].map(([l, parts]) => [l, new Map(parts)]));
  const placed: (string | null)[] = lines.map(() => null);
  const put = (i: number, location: string, sign: 1 | -1) => {
    const parts = left.get(location)!;
    for (const [part, n] of lines[i]!) parts.set(part, (parts.get(part) ?? 0) - sign * n);
    placed[i] = sign === 1 ? location : null;
  };
  const options = (i: number) =>
    [...left.keys()]
      .filter((l) => [...lines[i]!].every(([part, n]) => (left.get(l)!.get(part) ?? 0) >= n))
      .sort((a, b) => Number(b === prefer?.[i]) - Number(a === prefer?.[i]));
  for (const group of groups(lines)) {
    const order = group.sort(
      (a, b) =>
        Number(first?.[b] ?? false) - Number(first?.[a] ?? false) ||
        total(lines[b]!) - total(lines[a]!) ||
        a - b,
    );
    let tries = 0;
    const search = (at: number): boolean => {
      if (at === order.length) return true;
      for (const location of options(order[at]!)) {
        if (++tries > MAX_TRIES) return false;
        put(order[at]!, location, 1);
        if (search(at + 1)) return true;
        put(order[at]!, location, -1);
      }
      return false;
    };
    if (search(0)) continue;
    for (const i of order) {
      const [location] = options(i);
      if (location) put(i, location, 1);
    }
  }
  return { placed, left };
}
