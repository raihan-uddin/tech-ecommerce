import { request as httpRequest } from "node:http";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import {
  MAX_DOCUMENT_BYTES,
  MAX_IMAGE_BYTES,
  MAX_UPLOAD_REQUEST_BYTES,
} from "../../src/lib/upload-limits";
import { staffUser } from "../helpers/staff";

jest.setTimeout(120 * 1000);

// Axios refuses request bodies over 10 MB by default.
const ok = { validateStatus: () => true, maxBodyLength: Infinity, maxContentLength: Infinity };
const PNG_HEADER = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
/** A PNG of about `size` bytes: a real header, then padding. */
const png = (size: number) => Buffer.concat([PNG_HEADER, Buffer.alloc(size - PNG_HEADER.length)]);

function form(field: string, files: { content: Buffer; name: string; type: string }[]) {
  const body = new FormData();
  for (const f of files) {
    body.append(field, new Blob([new Uint8Array(f.content)], { type: f.type }), f.name);
  }
  return body;
}

// Issue 2337: Medusa's multipart routes keep files in memory without a limit of their own. The
// server refuses a body over its limit by its length, before it is read, and a photo over 5 MB.
medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("upload size limits", () => {
      beforeEach(async () => {
        resetRateLimits();
        await seedRoles(getContainer());
      });

      it("POST /admin/uploads: a photo up to 5 MB uploads; one larger, or a request over 20 MB, is 413", async () => {
        const writer = await staffUser(getContainer(), "writer");
        const upload = (files: Buffer[]) =>
          api.post(
            "/admin/uploads",
            form(
              "files",
              files.map((content, i) => ({ content, name: `p${i}.png`, type: "image/png" })),
            ),
            { headers: writer.headers, ...ok },
          );

        const fits = await upload([png(MAX_IMAGE_BYTES)]);
        expect(fits.status).toBe(200);

        const big = await upload([png(1000), png(MAX_IMAGE_BYTES + 1)]);
        expect(big.status).toBe(413);
        expect(big.data).toMatchObject({ code: "file_too_large", max_bytes: MAX_IMAGE_BYTES });
        expect(big.data.message).toMatch(/at most 5 MB per photo/);

        // Five photos of 4.5 MB: each is allowed, together they are more than one request takes.
        const many = await upload(Array.from({ length: 5 }, () => png(4.5 * 1024 * 1024)));
        expect(many.status).toBe(413);
        expect(many.data).toMatchObject({
          code: "file_too_large",
          max_bytes: MAX_UPLOAD_REQUEST_BYTES,
        });
      });

      it("POST /admin/products/import: a CSV over 10 MB is 413 before it is read", async () => {
        const owner = await staffUser(getContainer(), "owner");
        const csv = Buffer.alloc(MAX_DOCUMENT_BYTES + 1024 * 1024, "a");
        const res = await api.post(
          "/admin/products/import",
          form("file", [{ content: csv, name: "products.csv", type: "text/csv" }]),
          { headers: owner.headers, ...ok },
        );
        expect(res.status).toBe(413);
        expect(res.data).toMatchObject({ code: "file_too_large", max_bytes: MAX_DOCUMENT_BYTES });
        expect(res.data.message).toMatch(/product CSV may have at most 10 MB/);
      });

      /**
       * A multipart upload sent chunked, without Content-Length, as a proxy may forward it.
       * Resolves with the answer; a connection the server closes after answering is fine.
       */
      const chunked = (headers: Record<string, string>, file: Buffer) => {
        const base = new URL(api.defaults.baseURL ?? "");
        const head = Buffer.from(
          '--x\r\nContent-Disposition: form-data; name="files"; filename="a.png"\r\n' +
            "Content-Type: image/png\r\n\r\n",
        );
        const body = Buffer.concat([head, file, Buffer.from("\r\n--x--\r\n")]);
        // `reset`: the server closed the connection before the answer could be read. That is
        // how it stops a body too large to take, so it counts as stopped, not as a failure.
        type Outcome = { status: number; data: Record<string, unknown>; reset: boolean };
        return new Promise<Outcome>((resolve, reject) => {
          let status = 0;
          const reset = (err: NodeJS.ErrnoException) =>
            ["ECONNRESET", "EPIPE"].includes(err.code ?? "")
              ? resolve({ status, data: {}, reset: true })
              : reject(err);
          const req = httpRequest(
            {
              host: base.hostname,
              port: base.port,
              path: "/admin/uploads",
              method: "POST",
              headers: {
                ...headers,
                "content-type": "multipart/form-data; boundary=x",
                "transfer-encoding": "chunked",
              },
            },
            (res) => {
              status = res.statusCode ?? 0;
              let text = "";
              res.setEncoding("utf8");
              res.on("data", (c) => (text += c));
              res.on("error", reset);
              res.on("aborted", () => resolve({ status, data: {}, reset: true }));
              res.on("end", () =>
                resolve({ status, data: JSON.parse(text || "{}"), reset: false }),
              );
            },
          );
          // After the answer, the server may close the connection while this is still writing.
          req.on("error", reset);
          void (async () => {
            for (let at = 0; at < body.length && !req.destroyed; at += 64 * 1024) {
              if (!req.write(body.subarray(at, at + 64 * 1024))) {
                await new Promise((r) => {
                  req.once("drain", r);
                  req.once("close", r);
                });
              }
            }
            if (!req.destroyed) req.end();
          })();
        });
      };

      it("without a declared size: a small photo uploads, a body over 20 MB is stopped with 413", async () => {
        const writer = await staffUser(getContainer(), "writer");
        const headers = writer.headers as Record<string, string>;
        const uploadsSmall = async () => {
          const small = await chunked(headers, png(2000));
          expect(small).toMatchObject({ status: 200, reset: false });
          expect(String((small.data.files as { url: string }[])[0]!.url)).toMatch(/\.png$/);
        };
        await uploadsSmall();

        const big = await chunked(headers, png(MAX_UPLOAD_REQUEST_BYTES + 1024 * 1024));
        // Stopped either way: the 413 was read, or the connection was closed while writing
        // (under load the client can still be writing when the server closes after its 413).
        if (!big.reset || big.status) expect(big.status).toBe(413);
        if (!big.reset) {
          expect(big.data).toMatchObject({
            code: "file_too_large",
            max_bytes: MAX_UPLOAD_REQUEST_BYTES,
          });
        }
        // The server is fine afterwards, and the stopped body took nothing with it.
        await uploadsSmall();
      });

      it("a role without the right gets 403, not the size answer", async () => {
        const viewer = await staffUser(getContainer(), "support_readonly");
        const res = await api.post(
          "/admin/uploads",
          form("files", [
            {
              content: png(MAX_UPLOAD_REQUEST_BYTES + 1024 * 1024),
              name: "a.png",
              type: "image/png",
            },
          ]),
          { headers: viewer.headers, ...ok },
        );
        expect(res.status).toBe(403);
      });
    });
  },
});
