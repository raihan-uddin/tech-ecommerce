import { EventEmitter } from "node:events";
import { PassThrough, Writable } from "node:stream";
import { originAllowed } from "../admin-write-guard";
import {
  MAX_DOCUMENT_BYTES,
  MAX_IMAGE_BYTES,
  MAX_UPLOAD_REQUEST_BYTES,
  MULTIPART_OVERHEAD_BYTES,
} from "../upload-limits";
import { imageUploadsOnly, sniffImage, uploadSizeGuard, withExtension } from "../upload-types";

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

describe("upload size (issue 2337)", () => {
  const PNG = Buffer.from("\x89PNG\r\n\x1a\n", "latin1");
  type Answer = { status?: number; body?: { code?: string; max_bytes?: number; message?: string } };
  const run = (
    guard: typeof uploadSizeGuard,
    req: { method?: string; url: string; headers?: Record<string, string>; files?: unknown },
  ) => {
    const answer: Answer = {};
    const res = {
      status(code: number) {
        answer.status = code;
        return this;
      },
      json(body: Answer["body"]) {
        answer.body = body;
        return this;
      },
    };
    const headers = Object.fromEntries(
      Object.entries(req.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
    );
    const request = {
      method: req.method ?? "POST",
      originalUrl: req.url,
      url: req.url,
      files: req.files,
      get: (name: string) => headers[name.toLowerCase()],
    };
    let passed = false;
    guard(request as never, res as never, () => {
      passed = true;
    });
    return { passed, ...answer };
  };
  const multipart = (length: number | null) => ({
    "content-type": "multipart/form-data; boundary=x",
    ...(length === null ? {} : { "content-length": String(length) }),
  });

  it("refuses a body over its route's limit by its length, before it is read", () => {
    const photos = MAX_UPLOAD_REQUEST_BYTES + MULTIPART_OVERHEAD_BYTES;
    expect(run(uploadSizeGuard, { url: "/admin/uploads", headers: multipart(photos) }).passed).toBe(
      true,
    );
    const big = run(uploadSizeGuard, { url: "/admin/uploads?x=1", headers: multipart(photos + 1) });
    expect(big).toMatchObject({
      passed: false,
      status: 413,
      body: { code: "file_too_large", max_bytes: MAX_UPLOAD_REQUEST_BYTES },
    });
    expect(big.body?.message).toMatch(/at most 5 MB per photo and 20 MB per upload.*ছবি/);

    const csv = MAX_DOCUMENT_BYTES + MULTIPART_OVERHEAD_BYTES;
    expect(
      run(uploadSizeGuard, { url: "/admin/products/import", headers: multipart(csv) }).passed,
    ).toBe(true);
    const bigCsv = run(uploadSizeGuard, {
      url: "/Admin/Products/Import/",
      headers: multipart(csv + 1),
    });
    expect(bigCsv).toMatchObject({ status: 413, body: { max_bytes: MAX_DOCUMENT_BYTES } });
    expect(bigCsv.body?.message).toMatch(/product CSV may have at most 10 MB/);
  });

  it("leaves other requests alone", () => {
    const huge = multipart(MAX_UPLOAD_REQUEST_BYTES * 10);
    expect(run(uploadSizeGuard, { url: "/admin/media", headers: huge }).passed).toBe(true);
    expect(
      run(uploadSizeGuard, { method: "GET", url: "/admin/uploads", headers: huge }).passed,
    ).toBe(true);
    const json = { "content-type": "application/json", "content-length": "999999999" };
    expect(run(uploadSizeGuard, { url: "/admin/uploads", headers: json }).passed).toBe(true);
  });

  describe("a body without a length is counted as it streams", () => {
    /** A request stream without Content-Length, and the answer written to it. */
    const streamed = () => {
      const req = Object.assign(new PassThrough(), {
        method: "POST",
        originalUrl: "/admin/uploads",
        url: "/admin/uploads",
        get: (name: string) =>
          name.toLowerCase() === "content-type" ? "multipart/form-data; boundary=x" : undefined,
      });
      const answer: { status?: number; body?: { code?: string }; headers: Record<string, string> } =
        { headers: {} };
      const res = Object.assign(new EventEmitter(), {
        headersSent: false,
        writableFinished: false,
        setHeader: (k: string, v: string) => (answer.headers[k] = v),
        status(code: number) {
          answer.status = code;
          return this;
        },
        json(body: { code?: string }) {
          answer.body = body;
          this.headersSent = true;
          return this;
        },
      });
      let passed = false;
      uploadSizeGuard(req as never, res as never, () => {
        passed = true;
      });
      // Multer's part: it pipes the request into its parser.
      const got: Buffer[] = [];
      const parser = new Writable({
        write(chunk: Buffer, _enc, done) {
          got.push(chunk);
          done();
        },
      });
      return { req, res, answer, parsed: () => Buffer.concat(got).length, passed, parser };
    };
    const cap = MAX_UPLOAD_REQUEST_BYTES + MULTIPART_OVERHEAD_BYTES;
    const MB = Buffer.alloc(1024 * 1024);
    const tick = () => new Promise((r) => setImmediate(r));

    it("nothing is lost before multer pipes it, and a body up to the limit goes through whole", async () => {
      const s = streamed();
      expect(s.passed).toBe(true);
      s.req.write(Buffer.from("first"));
      await tick();
      s.req.pipe(s.parser);
      for (let i = 0; i < 20; i += 1) s.req.write(MB);
      s.req.end();
      await new Promise((r) => s.parser.on("finish", r));
      expect(s.parsed()).toBe(5 + 20 * MB.length);
      expect(s.answer.status).toBeUndefined();
    });

    it("past the limit: 413 once, multer gets at most one chunk more, and the connection closes after it", async () => {
      const s = streamed();
      s.req.pipe(s.parser);
      const destroyed = new Promise((r) => s.req.on("close", r));
      // A socket gives chunks of at most 64 KB.
      const chunk = Buffer.alloc(64 * 1024);
      while (s.answer.status === undefined) {
        s.req.write(chunk);
        await tick();
      }
      expect(s.answer).toMatchObject({
        status: 413,
        body: { code: "file_too_large" },
        headers: { Connection: "close" },
      });
      const atRefusal = s.parsed();
      expect(atRefusal).toBeLessThanOrEqual(cap + 2 * chunk.length);
      for (let i = 0; i < 10; i += 1) {
        s.req.write(chunk);
        await tick();
      }
      expect(s.parsed()).toBeLessThanOrEqual(atRefusal + chunk.length);
      s.res.emit("finish");
      await destroyed;
      expect(s.req.destroyed).toBe(true);
    });
  });

  it("refuses one photo over 5 MB after multer, also when the request is within its limit", () => {
    const photo = (size: number) => ({
      buffer: Buffer.concat([PNG, Buffer.alloc(size - PNG.length)]),
      mimetype: "image/png",
      originalname: "a.png",
    });
    const fits = run(imageUploadsOnly, { url: "/admin/uploads", files: [photo(MAX_IMAGE_BYTES)] });
    expect(fits.passed).toBe(true);
    const over = run(imageUploadsOnly, {
      url: "/admin/uploads",
      files: [photo(1000), photo(MAX_IMAGE_BYTES + 1)],
    });
    expect(over).toMatchObject({
      passed: false,
      status: 413,
      body: { max_bytes: MAX_IMAGE_BYTES },
    });
  });
});
