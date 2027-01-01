import { watchOrderPrices, type LowLine } from "../order-price-check";

const DRAFT = "/admin/draft-orders/order_1/edit/confirm";
const EDIT = "https://shop.test/admin/order-edits/order_1/confirm";
const lines: LowLine[] = [{ name: "Dome", quantity: 1, price: 900, lowest_price: 1000 }];
const post = { method: "POST", headers: { accept: "application/json" } };
const json = (body: unknown, status = 409) => new Response(JSON.stringify(body), { status });
const low = () => json({ code: "below_margin", message: "server", lines });

describe("the Confirm of a staff order or an order edit", () => {
  const real = globalThis.window;
  let answers: Response[];
  let calls: RequestInit[];
  let fresh: jest.Mock;
  let win: { fetch: typeof fetch; location: URL };
  const bodies = () => calls.map((c) => c?.body ?? null);

  beforeEach(() => {
    calls = [];
    fresh = jest.fn();
    win = {
      fetch: jest.fn(async (_: unknown, init: RequestInit) => {
        calls.push(init);
        return answers.shift()!;
      }) as never,
      location: new URL("https://shop.test/app/orders/order_1"),
    };
    (globalThis as { window?: unknown }).window = win;
  });
  afterAll(() => {
    (globalThis as { window?: unknown }).window = real;
  });

  it.each([DRAFT, EDIT])("asks, then sends the same call with the reason: %s", async (url) => {
    answers = [low(), json({ ok: true }, 200)];
    const ask = jest.fn(async () => "Box damaged");
    watchOrderPrices(ask, () => "back", fresh);
    expect((await win.fetch(url, post)).status).toBe(200);
    expect(ask).toHaveBeenCalledWith(lines);
    expect(fresh).toHaveBeenCalledTimes(1);
    expect(bodies()).toEqual([null, JSON.stringify({ below_margin_reason: "Box damaged" })]);
    const headers = new Headers(calls[1]!.headers);
    expect([headers.get("accept"), headers.get("content-type")]).toEqual([
      "application/json",
      "application/json",
    ]);
  });

  it("no reason: the page gets the refusal, with the text for the Owner", async () => {
    answers = [low()];
    watchOrderPrices(
      async () => null,
      () => "back",
      fresh,
    );
    const answer = await win.fetch(DRAFT, post);
    expect([answer.status, (await answer.json()).message]).toEqual([409, "back"]);
    expect(calls).toHaveLength(1);
    expect(fresh).not.toHaveBeenCalled();
  });

  it("asks again when it is still too low, and passes any other answer on", async () => {
    answers = [low(), low(), json({ message: "down" }, 503)];
    const ask = jest.fn(async () => "Box damaged");
    watchOrderPrices(ask, () => "back", fresh);
    expect((await win.fetch(DRAFT, post)).status).toBe(503);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(fresh).not.toHaveBeenCalled();
  });

  it.each(["/admin/draft-orders/order_1/edit", "/admin/order-edits"])(
    "starts without the earlier reason in another edit: %s",
    async (url) => {
      watchOrderPrices(
        async () => null,
        () => "back",
        fresh,
      );
      answers = [json({}, 400), json({}, 200)];
      await win.fetch(url, post);
      expect(fresh).not.toHaveBeenCalled();
      await win.fetch(url, post);
      expect(fresh).toHaveBeenCalledTimes(1);
    },
  );

  it("leaves other calls and other refusals alone, and stops after the undo", async () => {
    const ask = jest.fn(async () => "x");
    const undo = watchOrderPrices(ask, () => "back", fresh);
    answers = [
      low(),
      low(),
      json({ code: "needs_cost_view" }),
      new Response("no", { status: 409 }),
    ];
    await win.fetch("/admin/draft-orders/order_1/edit/items", post);
    await win.fetch(DRAFT, { method: "GET" });
    await win.fetch(DRAFT, post);
    expect((await win.fetch(DRAFT, post)).status).toBe(409);
    undo();
    answers = [low()];
    await win.fetch(DRAFT, post);
    expect(ask).not.toHaveBeenCalled();
  });
});
