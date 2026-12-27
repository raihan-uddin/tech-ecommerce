import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { MeiliConfig } from "../meili";
import { refusedLine, writeDocuments } from "../sync";

// A stand-in search server: a write that holds a product of `refused` fails as a whole, as in
// Meilisearch; `down` answers everything with 503; `disk` fails every write for lack of space.
describe("writing many documents (issue 2199)", () => {
  let server: Server;
  let cfg: MeiliConfig;
  let refused: Set<string>;
  let written: string[];
  let writes: number;
  let downAfter: number;
  let disk: boolean;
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
          return send(200, code ? { status: "failed", error: { code } } : { status: "succeeded" });
        }
        const ids = (JSON.parse(body) as { id: string }[]).map((d) => d.id);
        const bad = disk ? "no_space_left_on_device" : null;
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

  it("the line names ten products at most", () => {
    const ids = [...Array(12).keys()].map((i) => `p${i}`);
    expect(refusedLine({ indexed: 3, removed: 0, refused: ids })).toBe(
      "3 products written, 12 not written: ids=p0,p1,p2,p3,p4,p5,p6,p7,p8,p9 and 2 more",
    );
  });
});
