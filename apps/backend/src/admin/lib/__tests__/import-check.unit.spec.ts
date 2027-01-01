import { IMPORT_REFUSED, IMPORT_RUNNING } from "../../../lib/product-import-problems";
import { watchImports, type ImportNotice } from "../import-check";

const UPLOAD = "/admin/products/imports";
const problems = [{ kind: "mixed" }];
const refused = {
  type: "invalid_data",
  code: IMPORT_REFUSED,
  message: "server",
  problems,
  more: 0,
};
const post = { method: "POST" };

describe("the import page's calls (issue 1964)", () => {
  const real = globalThis.window;
  let answer: () => Response;
  let win: { fetch: typeof fetch; location: URL };
  let shown: ImportNotice[];
  const show = (text: string | null) => (n: ImportNotice) => {
    shown.push(n);
    return text;
  };
  const json = (body: unknown, status = 400) => new Response(JSON.stringify(body), { status });

  beforeEach(() => {
    shown = [];
    answer = () => json(refused);
    win = {
      fetch: jest.fn(async () => answer()) as never,
      location: new URL("https://shop.test/app/products/import"),
    };
    (globalThis as { window?: unknown }).window = win;
  });
  afterAll(() => {
    (globalThis as { window?: unknown }).window = real;
  });

  it("shows the problems and shortens the pop-up's text", async () => {
    watchImports(show("short"));
    const res = await win.fetch(UPLOAD, post);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ ...refused, message: "short" });
    expect(shown).toEqual([{ refusal: { problems, more: 0 } }]);

    answer = () => json({ code: IMPORT_RUNNING, message: "server" }, 409);
    const confirm = await win.fetch("https://shop.test/admin/products/imports/tx1/confirm", post);
    expect([confirm.status, (await confirm.json()).message]).toEqual([409, "short"]);
    expect(shown[1]).toEqual({ running: true });
  });

  it("shows the products below the minimum margin, or that the role cannot see costs (issue 2439)", async () => {
    watchImports(show("short"));
    const confirm = `${UPLOAD}/tx1/confirm`;
    const low = [{ kind: "margin", product: "Dome", sku: "CAM-1" }];
    answer = () => json({ code: "below_margin", message: "server", problems: low, more: 0 }, 409);
    expect((await (await win.fetch(confirm, post)).json()).message).toBe("short");
    expect(shown).toEqual([{ refusal: { problems: low, more: 0 } }]);

    answer = () => json({ code: "needs_cost_view", message: "server" }, 409);
    expect((await (await win.fetch(confirm, post)).json()).message).toBe("short");
    expect(shown[1]).toEqual({ noCosts: true });
  });

  it("keeps the server's text when the dialog did not open or our code fails", async () => {
    const stop = watchImports(show(null));
    expect(await (await win.fetch(UPLOAD, post)).json()).toEqual(refused);
    stop();
    watchImports(() => {
      throw new Error("broken");
    });
    expect(await (await win.fetch(UPLOAD, post)).json()).toEqual(refused);
  });

  it.each([
    ["another path", "/admin/products/batch", post],
    ["the older route", "/admin/products/import", post],
    ["a deeper path", "/admin/products/imports/tx/confirm/x", post],
    ["another method", UPLOAD, undefined],
    ["another site", "https://files.test/admin/products/imports", post],
  ])("does not touch %s", async (_name, url, init) => {
    watchImports(show("short"));
    const original = json(refused);
    answer = () => original;
    expect(await win.fetch(url, init)).toBe(original);
    expect(shown).toEqual([]);
  });

  it.each([
    ["success", new Response("{}", { status: 202 })],
    ["no JSON", new Response("<html>", { status: 502 })],
    ["another error", json({ message: "no" }, 403)],
    ["no problems in it", json({ ...refused, problems: [] })],
  ])("hands on the answer itself: %s", async (_name, original) => {
    watchImports(show("short"));
    answer = () => original;
    const res = await win.fetch(UPLOAD, post);
    expect(res).toBe(original);
    expect(res.bodyUsed).toBe(false);
    expect(shown).toEqual([]);
  });

  it("a network error stays one", async () => {
    watchImports(show("short"));
    answer = () => {
      throw new TypeError("Failed to fetch");
    };
    await expect(win.fetch(UPLOAD, post)).rejects.toThrow("Failed to fetch");
  });

  it("is removed on leaving, and never takes away a wrapper put on later", async () => {
    const original = win.fetch;
    const first = watchImports(show("short"));
    first();
    expect(win.fetch).toBe(original);

    const second = watchImports(show("short"));
    const ours = win.fetch;
    const later: typeof fetch = (...args) => ours(...args);
    win.fetch = later;
    second();
    second();
    expect(win.fetch).toBe(later);
    expect(await (await win.fetch(UPLOAD, post)).json()).toEqual(refused);
    expect(shown).toEqual([]);
  });
});
