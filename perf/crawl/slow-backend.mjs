// A busy Medusa with a real catalogue's record sizes, for local load tests (issue 1306). Proxies
// to the e2e mock Store API (run it with E2E_BULK=<n> for a large category) and:
//   - serves at most WORKERS requests at a time, first come first served; a product list takes
//     BASE_MS + PER_PRODUCT_MS for each product it returns, anything else BASE_MS. Under load the
//     queue grows, so small requests (redirects, categories) wait behind product lists;
//   - pads each product's metadata with PAD_KB of text, as the shop's own copy does on the live
//     shop (~17 KB a product, lib/sitemap.ts), so a page of 200 is over Next's 2 MB data cache.
//
//   WORKERS=2 BASE_MS=20 PER_PRODUCT_MS=3 PAD_KB=17 \
//     node perf/crawl/slow-backend.mjs <port> <mock url>
import { createServer, request } from "node:http";

const port = Number(process.argv[2] ?? 9702);
const target = new URL(process.argv[3] ?? "http://127.0.0.1:9701");
const WORKERS = Number(process.env.WORKERS ?? 2);
const BASE_MS = Number(process.env.BASE_MS ?? 20);
const PER_PRODUCT_MS = Number(process.env.PER_PRODUCT_MS ?? 3);
const PAD = "x".repeat(Number(process.env.PAD_KB ?? 17) * 1024);

let busy = 0;
let served = 0;
let maxQueue = 0;
let productRows = 0;
const queue = [];

function next() {
  while (busy < WORKERS && queue.length) {
    busy++;
    queue.shift()(() => {
      busy--;
      next();
    });
  }
}

/** Forwards the request; answers with the (padded) body and how many products it holds. */
function forward(req, body) {
  return new Promise((resolve) => {
    const up = request(
      {
        host: target.hostname,
        port: target.port,
        path: req.url,
        method: req.method,
        headers: req.headers,
      },
      (r) => {
        const chunks = [];
        r.on("data", (c) => chunks.push(c));
        r.on("end", () => {
          let out = Buffer.concat(chunks);
          let rows = 0;
          if (req.url.startsWith("/store/products") && r.statusCode === 200) {
            const json = JSON.parse(out.toString("utf8"));
            for (const p of json.products ?? []) p.metadata = { ...p.metadata, perf_copy: PAD };
            rows = json.products?.length ?? (json.product ? 1 : 0);
            if (json.product) json.product.metadata = { ...json.product.metadata, perf_copy: PAD };
            out = Buffer.from(JSON.stringify(json));
          }
          const headers = { ...r.headers, "content-length": String(out.length) };
          delete headers["transfer-encoding"];
          resolve({ status: r.statusCode ?? 502, headers, out, rows });
        });
      },
    );
    up.on("error", () => resolve({ status: 502, headers: {}, out: Buffer.alloc(0), rows: 0 }));
    up.end(body);
  });
}

createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    queue.push(async (done) => {
      served++;
      const answer = await forward(req, Buffer.concat(chunks));
      productRows += answer.rows;
      setTimeout(
        () => {
          res.writeHead(answer.status, answer.headers).end(answer.out);
          done();
        },
        BASE_MS + PER_PRODUCT_MS * answer.rows,
      );
    });
    maxQueue = Math.max(maxQueue, queue.length);
    next();
  });
}).listen(port, "127.0.0.1", () => {
  console.log(
    `slow backend :${port} -> ${target.href} workers=${WORKERS} base=${BASE_MS}ms ` +
      `perProduct=${PER_PRODUCT_MS}ms pad=${PAD.length / 1024}KB`,
  );
});

setInterval(() => {
  if (served) {
    console.log(
      `served=${served} productRows=${productRows} busy=${busy} queued=${queue.length} maxQueue=${maxQueue}`,
    );
  }
}, 5000).unref();
