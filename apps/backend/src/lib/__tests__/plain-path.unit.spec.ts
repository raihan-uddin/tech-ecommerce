import { MedusaError } from "@medusajs/framework/utils";
import { ConnectorBusyError } from "../connector-lock";
import { StockChangedError } from "../stock-edit-check";
import { StockBusyError } from "../stock-lock";
import { ALREADY_WORKING, handleError, hasNul, hasValidPath, noNulCharacter } from "../plain-path";

const valid = (originalUrl: string) => hasValidPath({ originalUrl, url: originalUrl } as never);

describe("request paths must be valid", () => {
  it("accepts what RFC 3986 allows, and percent-encoded text", () => {
    for (const path of [
      "/",
      "/store/products/",
      "/store/x/a-b_c.d~e!$&'()*+,;=:@f",
      `/store/x/${encodeURIComponent("সিসিটিভি ক্যামেরা")}`,
      `/admin/x/${encodeURIComponent('Price list (1) #2 "new".csv')}`,
      "/store/x/caf%c3%a9",
    ]) {
      expect([path, valid(path)]).toEqual([path, true]);
    }
  });

  it("does not look at the query string", () => {
    expect(valid('/store/products?q=ক "x" [1]')).toBe(true);
  });

  it("refuses every other character", () => {
    for (let code = 0; code < 256; code++) {
      const char = String.fromCharCode(code);
      if (/[A-Za-z0-9\-._~!$&'()*+,;=:@/?]/.test(char)) continue;
      expect([code, valid(`/store/a${char}b`)]).toEqual([code, false]);
    }
    for (const path of [
      "/store/ক",
      "/store/a%",
      "/store/a%4",
      "/store/a%zz",
      "/store/a%e0",
      "/store/a%00b",
    ]) {
      expect([path, valid(path)]).toEqual([path, false]);
    }
  });

  it("refuses a target that is not a path", () => {
    for (const target of ["*", "", "store/x", "http://shop.test/store/x", "?x=1"]) {
      expect([target, valid(target)]).toEqual([target, false]);
    }
  });
});

describe("texts in a body", () => {
  it("finds a NUL character in every text and key", () => {
    for (const body of [
      "a\0b",
      { name: "\0" },
      { items: [1, null, { note: "a\0" }] },
      { metadata: { "a\0b": true } },
    ]) {
      expect([body, hasNul(body)]).toEqual([body, true]);
    }
  });

  it("accepts every other body, also a deeply nested one", () => {
    let deep: unknown = "ক্যামেরা\n\t";
    for (let i = 0; i < 100_000; i++) deep = [deep];
    for (const body of [undefined, null, {}, "", { a: 1, b: [true, "\\u0000", "%00"] }, deep]) {
      expect(hasNul(body)).toBe(false);
    }
  });
});

describe("fields with their own rule (issue 2142)", () => {
  const passes = (originalUrl: string, body: unknown) => {
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    const next = jest.fn();
    noNulCharacter({ originalUrl, url: originalUrl, body } as never, res as never, next);
    expect(res.status.mock.calls).toEqual(next.mock.calls.length ? [] : [[400]]);
    return next.mock.calls.length === 1;
  };

  it.each([
    ["/store/products/prod_1/reviews", "text"],
    ["/store/products/prod_1/reviews", "title"],
    ["/store/products/prod_1/questions?x=1", "question"],
    ["/admin/reviews/rev_1", "reply"],
    ["/admin/questions/q_1", "answer"],
    ["/admin/returns/return_1/notice", "message"],
    ["/store/orders/lookup", "tracking_number"],
    ["/store/orders/lookup/", "phone"],
    ["/store/payment-collections/pay_1/payment-sessions", "data"],
    ["/auth/user/emailpass", "email"],
    ["/auth/user/emailpass/reset-password", "identifier"],
  ])("%s: %s is left to the route, every other field is checked", (path, field) => {
    expect(passes(path, { [field]: "a\0b" })).toBe(true);
    expect(passes(path, { [field]: "a", other: "a\0b" })).toBe(false);
    expect(passes("/store/contact", { [field]: "a\0b" })).toBe(false);
  });
});

describe("a conflict that Medusa answers (issue 2031)", () => {
  const logger = { info: jest.fn(), error: jest.fn() };
  const answer = (originalUrl: string, err: unknown) => {
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    const req = {
      originalUrl,
      url: originalUrl,
      path: originalUrl,
      scope: { resolve: () => logger },
    };
    handleError(err as never, req as never, res as never, jest.fn());
    return [res.status.mock.calls[0][0], res.json.mock.calls[0][0]];
  };
  const conflict = () => new MedusaError(MedusaError.Types.CONFLICT, "Timed-out acquiring lock.");
  beforeEach(() => logger.info.mockClear());

  it("staff read what to do; type and code stay, the original text is logged", () => {
    const [status, body] = answer("/admin/orders/order_1/fulfillments?fields=id", conflict());
    const [, core] = answer("/store/carts/cart_1", conflict());
    expect([status, body]).toEqual([409, { ...core, message: ALREADY_WORKING }]);
    expect(body).toMatchObject({ type: "conflict", code: "invalid_state_error" });
    expect(logger.info.mock.calls[0][0]).toContain("Timed-out acquiring lock.");
  });

  it("our own sentences for a 409 stay", () => {
    for (const err of [new StockBusyError(), new StockChangedError(7), new ConnectorBusyError()]) {
      const [status, body] = answer("/admin/inventory-items/iitem_1", err);
      expect([status, body.message]).toEqual([409, err.message]);
    }
  });

  it("the shop's answers and every other error stay as they are", () => {
    expect(answer("/store/carts/cart_1", conflict())[1].message).not.toBe(ALREADY_WORKING);
    expect(answer("/administration", conflict())[1].message).not.toBe(ALREADY_WORKING);
    const taken = new MedusaError(MedusaError.Types.DUPLICATE_ERROR, "Handle a already exists.");
    expect(answer("/admin/products", taken)).toEqual([
      422,
      expect.objectContaining({ message: "Handle a already exists." }),
    ]);
  });
});
