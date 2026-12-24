import { inflateSync } from "node:zlib";

/**
 * The text of a pdfkit PDF, one line per text run, for assertions in tests. It reads each
 * embedded font's ToUnicode map and the glyph strings of every page. Latin text comes back as
 * written; shaped Bangla comes back as its glyphs' characters, so match Latin fields only.
 */
export function pdfText(pdf: Buffer): string {
  const raw = Buffer.from(pdf).toString("latin1");
  const objects = new Map<string, { head: string; stream: string | null }>();
  for (const m of raw.matchAll(/(\d+) 0 obj\r?\n([\s\S]*?)endobj/g)) {
    const at = m[2]!.indexOf("stream\n");
    if (at < 0) {
      objects.set(m[1]!, { head: m[2]!, stream: null });
      continue;
    }
    const head = m[2]!.slice(0, at);
    const body = Buffer.from(m[2]!.slice(at + 7, m[2]!.lastIndexOf("\nendstream")), "latin1");
    let stream: string | null = null;
    try {
      stream = (head.includes("FlateDecode") ? inflateSync(body) : body).toString("latin1");
    } catch {
      // Not a stream this helper reads (a font file).
    }
    objects.set(m[1]!, { head, stream });
  }

  const utf16 = (hex: string) =>
    (hex.match(/.{4}/g) ?? []).map((u) => String.fromCharCode(parseInt(u, 16))).join("");
  /** Font resource name (F1, F2…) → glyph id → text. */
  const fonts = new Map<string, Map<number, string>>();
  for (const m of raw.matchAll(/\/(F\d+) (\d+) 0 R/g)) {
    const cmapRef = objects.get(m[2]!)?.head.match(/\/ToUnicode (\d+) 0 R/)?.[1];
    const cmap = cmapRef ? objects.get(cmapRef)?.stream : null;
    if (!cmap || fonts.has(m[1]!)) continue;
    const glyphs = new Map<number, string>();
    for (const r of cmap.matchAll(/<([0-9a-f]+)>\s*<[0-9a-f]+>\s*\[([^\]]*)\]/gi)) {
      [...r[2]!.matchAll(/<([0-9a-f]+)>/gi)].forEach((u, i) =>
        glyphs.set(parseInt(r[1]!, 16) + i, utf16(u[1]!)),
      );
    }
    for (const c of cmap.matchAll(/^<([0-9a-f]+)>\s*<([0-9a-f]+)>\s*$/gim)) {
      glyphs.set(parseInt(c[1]!, 16), utf16(c[2]!));
    }
    fonts.set(m[1]!, glyphs);
  }

  const lines: string[] = [];
  for (const { stream } of objects.values()) {
    if (!stream || !/\bTf\b/.test(stream)) continue;
    let font: Map<number, string> | undefined;
    for (const op of stream.matchAll(/\/(F\d+) [\d.]+ Tf|\[([^\]]*)\] TJ/g)) {
      if (op[1]) font = fonts.get(op[1]);
      else {
        lines.push(
          [...op[2]!.matchAll(/<([0-9a-f]+)>/gi)]
            .flatMap((h) => h[1]!.match(/.{4}/g) ?? [])
            .map((g) => font?.get(parseInt(g, 16)) ?? "")
            .join(""),
        );
      }
    }
  }
  return lines.join("\n");
}
