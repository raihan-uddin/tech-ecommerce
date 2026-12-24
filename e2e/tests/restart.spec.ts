import { spawn, type ChildProcess } from "node:child_process";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, test, type APIRequestContext } from "@playwright/test";

// A restart of the same container (issue 2057): a page dropped before it must not come back from
// the disk. The spec starts and stops the built shop itself, on a port of its own. E2E_RESTART is
// its folder, from the repo root: a copy when another shop runs on the build (shared stored pages).
//
//   node e2e/mock/store-api.ts 9100
//   E2E_RESTART=apps/storefront E2E_MOCK=1 REVALIDATE_SECRET=… MEDUSA_PUBLISHABLE_KEY=pk_mock pnpm test:e2e restart --project=desktop
const SECRET = process.env.REVALIDATE_SECRET;
test.skip(!process.env.E2E_RESTART, "needs E2E_RESTART, the folder of a built shop");

const MOCK = process.env.MEDUSA_BACKEND_URL ?? "http://127.0.0.1:9100";
const PORT = process.env.E2E_RESTART_PORT ?? "3005";
const SHOP = `http://127.0.0.1:${PORT}`;
const STOREFRONT = new URL(`../../${process.env.E2E_RESTART}/`, import.meta.url);
const HANDLE = "hikvision-ipc2102-4mp";

let shop: ChildProcess | undefined;
async function start(request: APIRequestContext) {
  shop = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start"], {
    cwd: fileURLToPath(STOREFRONT),
    env: { ...process.env, PORT, MEDUSA_BACKEND_URL: MOCK },
    stdio: "ignore",
  });
  await expect
    .poll(
      () =>
        request.get(`${SHOP}/api/health`).then(
          (res) => res.ok(),
          () => false,
        ),
      {
        timeout: 60_000,
      },
    )
    .toBe(true);
}
async function stop() {
  if (!shop || shop.exitCode !== null) return;
  const gone = once(shop, "exit");
  shop.kill();
  await gone;
}

async function visit(request: APIRequestContext) {
  const res = await request.get(`${SHOP}/${HANDLE}`);
  expect(res.status()).toBe(200);
  return {
    cache: res.headers()["x-nextjs-cache"],
    soldOut: /schema\.org\/OutOfStock/.test(await res.text()),
  };
}
async function drop(request: APIRequestContext) {
  const body = JSON.stringify({ tags: [`product:${HANDLE}`] });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", SECRET!).update(`${timestamp}.${body}`).digest("hex");
  const res = await request.post(`${SHOP}/api/revalidate`, {
    headers: {
      "content-type": "application/json",
      "x-revalidate-timestamp": timestamp,
      "x-revalidate-signature": `sha256=${signature}`,
    },
    data: body,
  });
  expect(res.status()).toBe(200);
}

let product = "";
const stock = (request: APIRequestContext, state = "") =>
  request.post(`${MOCK}/__mock/stock?product=${product}${state && `&state=${state}`}`);
test.afterAll(async ({ request }) => {
  if (product) await stock(request);
  if (shop?.exitCode === null) await drop(request);
  await stop();
});

test("a product sold out before the restart is sold out at the first visit after it", async ({
  request,
}) => {
  // Not a skip: CI must not pass without it.
  expect(SECRET, "REVALIDATE_SECRET is not set").toBeTruthy();
  test.setTimeout(180_000);
  const found = await request.get(`${MOCK}/store/products?handle=${HANDLE}`);
  product = ((await found.json()) as { products: { id: string }[] }).products[0]!.id;
  await start(request);
  await drop(request);
  await visit(request);
  expect(await visit(request)).toEqual({ cache: "HIT", soldOut: false });
  await stock(request, "out");
  await drop(request);
  await stop();

  await start(request);
  expect(await visit(request)).toEqual({ cache: "MISS", soldOut: true });
  // And the page made since stays stored through the next one.
  await stop();
  await start(request);
  expect(await visit(request)).toEqual({ cache: "HIT", soldOut: true });
  // Nobody knows what was dropped: every stored page is made again.
  await stop();
  await writeFile(new URL(".next/cache/dropped-tags.json", STOREFRONT), '{"product:');
  await start(request);
  expect(await visit(request)).toEqual({ cache: "MISS", soldOut: true });
});
