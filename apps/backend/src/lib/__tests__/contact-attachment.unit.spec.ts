import {
  checkContactAttachment,
  FILE_TOO_LARGE,
  FILE_TYPE,
  MAX_CONTACT_ATTACHMENT_BASE64,
  MAX_CONTACT_ATTACHMENT_BYTES,
} from "../contact-attachment";

const png = () => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const jpeg = () => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
const webp = () => {
  const buf = Buffer.alloc(16);
  buf.write("RIFF", 0);
  buf.write("WEBP", 8);
  return buf;
};
const gif = () => Buffer.from("GIF89a");
const avif = () => {
  const buf = Buffer.alloc(32);
  buf.writeUInt32BE(32, 0);
  buf.write("ftyp", 4);
  buf.write("avif", 8);
  return buf;
};
const pdf = () => {
  const start = "%PDF-1.4\n";
  const mid = "1 0 obj<<>>endobj\n";
  const end = "%%EOF";
  return Buffer.from(start + mid + " ".repeat(64) + end);
};

const check = (buf: Buffer, filename = "file.bin") =>
  checkContactAttachment({ filename, content_base64: buf.toString("base64") });

describe("checkContactAttachment (#851)", () => {
  it("accepts PNG, JPEG, WebP and a real PDF, and names them from the bytes", () => {
    expect(check(png(), "shot.SVG")).toMatchObject({ ok: true, mime: "image/png", ext: "png" });
    expect(check(jpeg(), "a.jpg")).toMatchObject({ ok: true, mime: "image/jpeg", ext: "jpg" });
    expect(check(webp(), "a.webp")).toMatchObject({ ok: true, mime: "image/webp", ext: "webp" });
    const ok = check(pdf(), "../invoice.html");
    expect(ok).toMatchObject({ ok: true, mime: "application/pdf", ext: "pdf" });
    if (ok.ok) expect(ok.filename.endsWith(".pdf")).toBe(true);
    if (ok.ok) expect(ok.filename.includes("/")).toBe(false);
  });

  it("rejects GIF, AVIF, SVG, HTML and a PDF that can run code", () => {
    for (const buf of [
      gif(),
      avif(),
      Buffer.from("<svg><script>alert(1)</script></svg>"),
      Buffer.from("<!DOCTYPE html><html></html>"),
      Buffer.from("<html><body>x</body></html>"),
    ]) {
      const res = check(buf);
      expect(res).toMatchObject({ ok: false, code: "file_type", message: FILE_TYPE });
    }
    const bad = Buffer.from(`%PDF-1.4\n${" ".repeat(40)}/JavaScript (alert) %%EOF`);
    const res = check(bad.length >= 64 ? bad : Buffer.concat([bad, Buffer.from(" ".repeat(64))]));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.message).toMatch(/JavaScript/);
  });

  it("rejects a file over 5 MB and junk base64", () => {
    const big = Buffer.alloc(MAX_CONTACT_ATTACHMENT_BYTES + 1);
    png().copy(big);
    expect(check(big)).toMatchObject({
      ok: false,
      code: "file_too_large",
      message: FILE_TOO_LARGE,
    });
    expect(checkContactAttachment({ filename: "a.png", content_base64: "!!!!" })).toMatchObject({
      ok: false,
      code: "file_type",
    });
    expect(
      checkContactAttachment({
        filename: "a.png",
        content_base64: "A".repeat(MAX_CONTACT_ATTACHMENT_BASE64 + 1),
      }),
    ).toMatchObject({ ok: false, code: "file_too_large" });
  });
});
