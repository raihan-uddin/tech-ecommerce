import net from "node:net";

/**
 * A small TCP proxy in front of a real Redis, so a test can cut the app off from Redis (`down`),
 * make Redis stop answering (`freeze`) and bring it back (`up`) without touching Redis itself.
 */
export function redisProxy(target: URL, port: number) {
  const url = new URL(target);
  url.hostname = "127.0.0.1";
  url.port = String(port);
  const sockets = new Set<net.Socket>();
  let server: net.Server | undefined;
  let frozen = false;

  const down = async () => {
    const closed = new Promise((r) => (server ? server.close(r) : r(null)));
    server = undefined;
    frozen = false;
    for (const s of sockets) s.destroy();
    await closed;
  };
  const up = async () => {
    if (server) await down();
    await new Promise<void>((resolve) => {
      server = net.createServer((from) => {
        const to = net.connect(Number(target.port || 6379), target.hostname);
        for (const s of [from, to]) {
          sockets.add(s);
          s.on("error", () => undefined);
          s.on("close", () => (sockets.delete(s), from.destroy(), to.destroy()));
        }
        // Frozen: connections stay open and take requests, but nothing is answered.
        from.on("data", (d) => void (!frozen && to.write(d)));
        to.on("data", (d) => void (!frozen && from.write(d)));
      });
      server.listen(port, "127.0.0.1", resolve);
    });
  };
  return {
    url: url.toString(),
    up,
    down,
    freeze: () => void (frozen = true),
    isUp: () => !!server && !frozen,
  };
}
