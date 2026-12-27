import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { MeiliConfig } from "../meili";
import { MAX_REFUSED, refusedLine, writeDocuments } from "../sync";

// A stand-in search server: a write that holds a product of `refused` fails as a whole, as in
// Meilisearch; `down` answers everything with 503; `disk` fails every write for lack of space,
// `internal` with an error of the server's own.
describe("writing many documents (issue 2199)", () => {
  let server: Server;
  let cfg: MeiliConfig;
  let refused: Set<string>;
  let written: string[];
  let writes: number;
  let downAfter: number;
  let disk: boolean;
  let internal: boolean;
  const errors = new Map<number, string | null>();

  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const send = (status: number, json: object) =>
          res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(json));
        if (writes >= downAfter) return send(503, {});
        if (req.url === "/health") return send(200, { status: "available" });
        const task = /^\/tasks\/(\d+)/.exec(req.url!);
        if (task) {
          const code = errors.get(Number(task[1]));
          return send(
            200,
            code
              ? {
                  status: "failed",
                  error: { code, type: code === "internal" ? "internal" : "invalid_request" },
                }
              : { status: "succeeded" },
          );
        }
        const ids = (JSON.parse(body) as { id: string }[]).map((d) => d.id);
        const bad = disk ? "no_space_left_on_device" : internal ? "internal" : null;
        const code = bad ?? (ids.some((id) => refused.has(id)) ? "invalid_document_id" : null);
        writes += 1;
        errors.set(writes, code);
        if (!code) written.push(...ids);
        send(202, { taskUid: writes });
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    cfg = {
      host: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      key: "",
      index: "p",
    };
  });
  afterAll(() => new Promise((r) => server.close(r)));
  beforeEach(() => {
    refused = new Set();
    written = [];
    writes = 0;
    downAfter = Infinity;
    disk = false;
    internal = false;
  });

  const docs = [...Array(1100).keys()].map((i) => ({ id: `prod_${i}` }));

  it("writes the others and names the refused ones, in few writes", async () => {
    refused = new Set(["prod_0", "prod_700"]);
    const out = await writeDocuments(cfg, docs);
    expect(out.map((r) => r.id)).toEqual(["prod_0", "prod_700"]);
    expect(out[0]!.error).toContain("invalid_document_id");
    expect(written.sort()).toEqual(
      docs
        .map((d) => d.id)
        .filter((id) => !refused.has(id))
        .sort(),
    );
    expect(writes).toBeLessThan(50);
  });

  it("nothing refused: one write for each 500", async () => {
    expect(await writeDocuments(cfg, docs)).toEqual([]);
    expect(writes).toBe(3);
  });

  it("a server that stops answering, also halfway, or has a full disk ends the run at once", async () => {
    downAfter = 0;
    await expect(writeDocuments(cfg, docs)).rejects.toThrow("503");
    expect(writes).toBe(0);
    refused = new Set(["prod_0"]);
    downAfter = 2;
    await expect(writeDocuments(cfg, docs)).rejects.toThrow("503");
    expect(writes).toBe(2);
    downAfter = Infinity;
    disk = true;
    writes = 0;
    await expect(writeDocuments(cfg, docs)).rejects.toThrow("no_space_left_on_device");
    expect(writes).toBe(1);
  });

  it("an error of the server's own is not a refused product: the run ends at once", async () => {
    internal = true;
    await expect(writeDocuments(cfg, docs)).rejects.toThrow("failed: internal");
    expect(writes).toBe(1);
  });

  it("20 refused products are skipped; with the 21st the run gives up and says why", async () => {
    expect(MAX_REFUSED).toBe(20);
    refused = new Set(docs.slice(-20).map((d) => d.id));
    expect(await writeDocuments(cfg, docs)).toHaveLength(20);
    expect(written).toHaveLength(1080);
    refused = new Set(docs.slice(-21).map((d) => d.id));
    await expect(writeDocuments(cfg, docs)).rejects.toThrow(
      /^more than 20 products refused, the first: meilisearch task \d+ failed: invalid_document_id$/,
    );
  });

  it("everything refused: gives up after a few writes", async () => {
    refused = new Set(docs.map((d) => d.id));
    await expect(writeDocuments(cfg, docs)).rejects.toThrow("more than 20 products refused");
    expect(written).toEqual([]);
    expect(writes).toBeLessThanOrEqual(60);
  });

  it("the line names ten products at most", () => {
    const ids = [...Array(12).keys()].map((i) => `p${i}`);
    expect(refusedLine({ indexed: 3, removed: 0, refused: ids })).toBe(
      "3 products written, 12 not written: ids=p0,p1,p2,p3,p4,p5,p6,p7,p8,p9 and 2 more",
    );
  });
});
