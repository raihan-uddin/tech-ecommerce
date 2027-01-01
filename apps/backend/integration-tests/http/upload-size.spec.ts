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

      it("a multipart body without a length is not read: 411", async () => {
        const writer = await staffUser(getContainer(), "writer");
        const base = new URL(api.defaults.baseURL ?? "");
        const status = await new Promise<number>((resolve, reject) => {
          const req = httpRequest(
            {
              host: base.hostname,
              port: base.port,
              path: "/admin/uploads",
              method: "POST",
              headers: {
                ...(writer.headers as Record<string, string>),
                "content-type": "multipart/form-data; boundary=x",
                "transfer-encoding": "chunked",
              },
            },
            (res) => {
              res.resume();
              resolve(res.statusCode ?? 0);
            },
          );
          req.on("error", reject);
          req.write("--x\r\n");
          req.end();
        });
        expect(status).toBe(411);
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
