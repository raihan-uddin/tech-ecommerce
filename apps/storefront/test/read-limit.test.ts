import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { actionAsyncStorage } from "next/dist/server/app-render/action-async-storage.external";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { startReadLimit, withReadLimit } from "../src/lib/read-limit.ts";

// Next keeps its own AsyncLocalStorage from code outside its server.
vi.mock("next/dist/server/app-render/work-unit-async-storage.external", async () => {
  const { AsyncLocalStorage } = await import("node:async_hooks");
  return { workUnitAsyncStorage: new AsyncLocalStorage() };
});
vi.mock("next/dist/server/app-render/action-async-storage.external", async () => {
  const { AsyncLocalStorage } = await import("node:async_hooks");
  return { actionAsyncStorage: new AsyncLocalStorage() };
});

// Node's real fetch against a server that takes the connection and never answers (issue 1996).
let hangs = false;
let stalls = false;
let closed = 0;
let delay = 0;
let backend: Server;
let other: Server;
const listen = (server: Server) =>
  new Promise<string>((done) =>
    server.listen(0, "127.0.0.1", () =>
      done(`http://127.0.0.1:${(server.address() as AddressInfo).port}`),
    ),
  );
let url = "";
let otherUrl = "";
beforeAll(async () => {
  backend = createServer((req, res) => {
    if (hangs || req.url!.startsWith("/stuck")) return void res.on("close", () => closed++);
    // The answer begins and never ends (issue 2109).
    if (stalls) return void res.writeHead(200, { "content-type": "text/plain" }).flushHeaders();
    setTimeout(() => res.end("ok"), delay);
  });
  other = createServer((_, res) => void setTimeout(() => res.end("ok"), 2500));
  [url, otherUrl] = await Promise.all([listen(backend), listen(other)]);
  startReadLimit(url, () => fetch(`${url}/look`), { normal: 1500, hanging: 200 });
});
afterAll(() => {
  for (const server of [backend, other]) {
    server.closeAllConnections();
    server.close();
  }
});
beforeEach(async () => {
  hangs = stalls = false;
  delay = 0;
  await fetch(url);
  closed = 0;
});

/** How long a read waited before it failed. */
async function waited(path = "/") {
  const began = performance.now();
  await expect(fetch(url + path).then((res) => res.text())).rejects.toBeInstanceOf(TypeError);
  return performance.now() - began;
}
const FULL = 1400;

describe("the time limit of reads at the backend", { timeout: 30_000 }, () => {
  it("ends reads without an answer and closes their connections; the next ones wait shortly", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    hangs = true;
    for (const ms of await Promise.all([waited("/a"), waited("/b")])) {
      expect(ms).toBeGreaterThan(FULL);
      expect(ms).toBeLessThan(5000);
    }
    await expect.poll(() => closed).toBe(2);
    expect(await waited("/c")).toBeLessThan(FULL);
    expect(await waited("/a")).toBeLessThan(FULL);
    // The timer notices the return, without a visitor.
    hangs = false;
    await new Promise((done) => setTimeout(done, 3500));
    hangs = true;
    expect(await waited("/a")).toBeGreaterThan(FULL);
  });

  it("an answer that begins and never ends counts as a backend that hangs, until one is whole", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stalls = true;
    for (const ms of await Promise.all([waited("/a"), waited("/b")])) {
      expect(ms).toBeGreaterThan(FULL);
      expect(ms).toBeLessThan(5000);
    }
    expect(await waited("/c")).toBeLessThan(FULL);
    expect(await waited("/a")).toBeLessThan(FULL);
    // The timer notices the return, without a visitor.
    stalls = false;
    await new Promise((done) => setTimeout(done, 3500));
    stalls = true;
    expect(await waited("/a")).toBeGreaterThan(FULL);
  });

  it("the same read twice is one slow read, not a backend that hangs", async () => {
    hangs = true;
    await Promise.all([waited("/a"), waited("/a")]);
    expect(await waited("/b")).toBeGreaterThan(FULL);
  });

  it("a busy backend that answers everything late is never cut off", async () => {
    delay = 900; // of 1500: as 3 to 6 s of the real limit
    const answers = [];
    for (let round = 0; round < 3; round++) {
      answers.push(
        ...(await Promise.all(
          Array.from({ length: 20 }, (_, i) => fetch(`${url}/${i}`).then((res) => res.text())),
        )),
      );
    }
    expect(answers).toEqual(Array.from({ length: 60 }, () => "ok"));
  });

  it("when half of the reads hang, the other half is answered, slow ones too", async () => {
    delay = 700; // longer than the short limit
    for (let round = 0; round < 3; round++) {
      const [good, stuck] = await Promise.all([
        Promise.all(
          Array.from({ length: 8 }, (_, i) => fetch(`${url}/${i}`).then((res) => res.text())),
        ),
        Promise.all(Array.from({ length: 8 }, (_, i) => waited(`/stuck${i}`))),
      ]);
      expect(good).toEqual(Array.from({ length: 8 }, () => "ok"));
      for (const ms of stuck) expect(ms).toBeGreaterThan(FULL);
    }
  });

  it("leaves writes, a shopper's action, other servers and `null` alone", async () => {
    hangs = true;
    const give = AbortSignal.timeout(3500);
    const gaveUp = (init: RequestInit = {}) =>
      fetch(url, { ...init, signal: give }).catch((err: Error) => err.name);
    const during = (phase: string) =>
      actionAsyncStorage.run({ isAction: true } as never, () =>
        workUnitAsyncStorage.run({ type: "request", phase } as never, () => gaveUp()),
      );
    expect(
      await Promise.all([
        gaveUp({ method: "POST" }),
        gaveUp({ method: "DELETE" }),
        during("action"),
        withReadLimit(null, () => gaveUp()),
        fetch(otherUrl).then((res) => res.text()),
        during("render"), // the page rendered with the action's answer
      ]),
    ).toEqual(["TimeoutError", "TimeoutError", "TimeoutError", "TimeoutError", "ok", "TypeError"]);
  });
});
