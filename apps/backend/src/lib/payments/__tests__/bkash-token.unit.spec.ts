import net from "node:net";
import type { AddressInfo } from "node:net";
import { encryptJson } from "../../secrets/encryption";
import { GatewayNoAnswer } from "../gateways";
import { resetBkashTokens, settlePayment, type BkashConfig } from "../bkash";

// Where the bKash token comes from (issue 1797): bKash allows two new ones an hour, and a Redis
// that does not answer must not hold up a payment. On a small stand-in Redis. No request leaves
// the test.

// Obviously fake values, built at run time; no real key is ever used in tests.
const fake = (name: string) => ["test", name].join("-");
const cfg: BkashConfig = {
  mode: "sandbox",
  username: fake("user"),
  password: fake("pw"),
  app_key: fake("appkey"),
  app_secret: fake("appsecret"),
};
const HOUR = 3_600_000;

/** What Redis holds for the token, how often it was read, and whether Redis answers at all. */
const redis = { value: null as string | null, reads: 0, frozen: false };
const sockets = new Set<net.Socket>();
const bulk = (s: string | null) => (s === null ? "$-1\r\n" : `$${s.length}\r\n${s}\r\n`);
const server = net.createServer((socket) => {
  sockets.add(socket);
  socket.on("error", () => undefined);
  socket.on("data", (data) => {
    if (redis.frozen) return;
    // Commands arrive as "*3\r\n$3\r\nset\r\n…": every second line after the count is a word.
    for (const command of data.toString().split(/(?=\*\d+\r\n\$)/)) {
      const [name, , value] = command.split("\r\n").filter((_, i) => i > 0 && i % 2 === 0);
      if (name === "get") redis.reads++;
      if (name === "set" && !(redis.value && /\r\nNX\r\n/i.test(command))) redis.value = value!;
      socket.write(
        name === "get" ? bulk(redis.value) : name === "info" ? bulk("redis_version:7") : "+OK\r\n",
      );
    }
  });
});

const stored = (id_token: string, expires_at: number) =>
  encryptJson({ id_token, expires_at }, { aad: "bkash.token" });

/** The tokens the payment calls used, and how many new ones bKash was asked for. */
let used: string[] = [];
let grants = 0;
/** One look at a payment that was started and not paid. */
const ask = () =>
  settlePayment(cfg, "TR1", "10.00", null).then((v) => expect(v).toEqual({ state: "pending" }));

const before = process.env.REDIS_URL;
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  // Read on the first call.
  process.env.REDIS_URL = `redis://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  if (before === undefined) delete process.env.REDIS_URL;
  else process.env.REDIS_URL = before;
  for (const s of sockets) s.destroy();
  await new Promise((r) => server.close(r));
});
beforeEach(() => {
  resetBkashTokens(); // as after a restart of the server
  Object.assign(redis, { value: null, reads: 0, frozen: false });
  used = [];
  grants = 0;
  jest.spyOn(global, "fetch").mockImplementation(async (url, init) => {
    if (String(url).endsWith("/auth/grant-token")) {
      grants++;
      return Response.json({ statusCode: "0000", id_token: `new-${grants}`, expires_in: 3600 });
    }
    used.push((init!.headers as Record<string, string>).authorization!);
    return Response.json({ paymentId: "TR1", transactionStatus: "Initiated" });
  });
});
afterEach(() => {
  jest.restoreAllMocks();
});

it("a token found in Redis is kept: the next payment needs no Redis and no new token", async () => {
  redis.value = stored("shared", Date.now() + HOUR);
  await ask();
  redis.frozen = true;
  await ask();
  expect({ used, grants, reads: redis.reads }).toEqual({
    used: ["shared", "shared"],
    grants: 0,
    reads: 1,
  });
});

it("an expired token of its own: takes the one another server put in Redis since", async () => {
  await ask();
  expect({ used, grants }).toEqual({ used: ["new-1"], grants: 1 });
  const later = Date.now() + 2 * HOUR;
  jest.spyOn(Date, "now").mockReturnValue(later);
  redis.value = stored("shared", later + HOUR);
  await ask();
  expect({ used, grants }).toEqual({ used: ["new-1", "shared"], grants: 1 });
});

it("an expired token in Redis is not used", async () => {
  redis.value = stored("old", Date.now() - 1);
  await ask();
  expect({ used, grants }).toEqual({ used: ["new-1"], grants: 1 });
});

it("a login without a readable answer: not sent again for a minute, by no server", async () => {
  const login = jest.mocked(global.fetch).getMockImplementation()!;
  jest.spyOn(global, "fetch").mockImplementation(async (url) => {
    if (String(url).endsWith("/auth/grant-token")) grants++;
    return new Response("<html>502 Bad Gateway</html>", { status: 502 });
  });
  const start = Date.now();
  const now = jest.spyOn(Date, "now");
  for (let i = 0; i < 9; i++) {
    now.mockReturnValue(start + i * 5000);
    await expect(ask()).rejects.toThrow(GatewayNoAnswer);
    if (i === 4) resetBkashTokens(); // another server: it finds the note in Redis
  }
  expect(grants).toBe(1);

  // A token that another server got meanwhile is used at once.
  const note = redis.value;
  jest.spyOn(global, "fetch").mockImplementation(login);
  redis.value = stored("shared", start + HOUR);
  await ask();
  expect({ used, grants }).toEqual({ used: ["shared"], grants: 1 });

  // The minute is over.
  resetBkashTokens();
  redis.value = note;
  now.mockReturnValue(start + 60_001);
  await ask();
  expect({ used, grants }).toEqual({ used: ["shared", "new-2"], grants: 2 });
});

// Last: the commands it leaves unanswered are still open on the connection.
it("a Redis that does not answer holds a payment up for seconds only, and one new token does", async () => {
  await ask(); // connected
  resetBkashTokens();
  redis.frozen = true;
  const at = Date.now();
  await ask();
  await ask();
  expect(Date.now() - at).toBeLessThan(8000);
  expect({ used, grants }).toEqual({ used: ["new-1", "new-2", "new-2"], grants: 2 });
}, 20_000);
