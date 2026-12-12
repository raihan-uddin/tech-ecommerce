import { originAllowed } from "../admin-write-guard";
import { sniffImage, withExtension } from "../upload-types";

const bytes = (...parts: (string | number[])[]) =>
  Buffer.concat(
    parts.map((p) => (typeof p === "string" ? Buffer.from(p, "latin1") : Buffer.from(p))),
  );

/** An ISO-BMFF `ftyp` box with a major brand and compatible brands. */
const ftyp = (major: string, ...compatible: string[]) => {
  const body = bytes("ftyp", major, [0, 0, 0, 0], ...compatible);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(body.length + 4);
  return Buffer.concat([size, body, Buffer.alloc(16)]);
};

describe("sniffImage (H1, issue 371)", () => {
  it("knows the five allowed image types by their bytes", () => {
    expect(sniffImage(bytes([0xff, 0xd8, 0xff, 0xe0]))?.mime).toBe("image/jpeg");
    expect(sniffImage(bytes("\x89PNG\r\n\x1a\n", [0, 0]))?.mime).toBe("image/png");
    expect(sniffImage(bytes("GIF89a", [1, 0]))?.mime).toBe("image/gif");
    expect(sniffImage(bytes("GIF87a", [1, 0]))?.mime).toBe("image/gif");
    expect(sniffImage(bytes("RIFF", [0, 0, 0, 0], "WEBPVP8 "))?.mime).toBe("image/webp");
    expect(sniffImage(ftyp("avif", "mif1", "miaf"))?.mime).toBe("image/avif");
    expect(sniffImage(ftyp("mif1", "avif"))?.mime).toBe("image/avif");
  });

  it("refuses everything else", () => {
    for (const b of [
      bytes("<!doctype html><script>"),
      bytes('<svg xmlns="http://www.w3.org/2000/svg">'),
      bytes("%PDF-1.7"),
      bytes("RIFF", [0, 0, 0, 0], "WAVE"),
      ftyp("heic", "mif1", "heic"),
      ftyp("isom", "mp41"),
      Buffer.alloc(0),
      bytes([0xff, 0xd8]),
    ]) {
      expect(sniffImage(b)).toBeNull();
    }
  });

  it("names the file after its real type", () => {
    expect(withExtension("promo.html", "png")).toBe("promo.png");
    expect(withExtension("photo", "jpg")).toBe("photo.jpg");
    expect(withExtension(".html", "gif")).toBe("image.gif");
  });
});

describe("originAllowed", () => {
  it("matches ADMIN_CORS entries exactly or by regex", () => {
    const cors = "https://admin.example.com, http://localhost:9000/,/^https:\\/\\/a\\d\\.test$/";
    expect(originAllowed("https://admin.example.com", cors)).toBe(true);
    expect(originAllowed("http://localhost:9000", cors)).toBe(true);
    expect(originAllowed("https://a1.test", cors)).toBe(true);
    expect(originAllowed("https://media.example.com", cors)).toBe(false);
    expect(originAllowed("https://admin.example.com.evil.test", cors)).toBe(false);
    expect(originAllowed("null", cors)).toBe(false);
  });
});
