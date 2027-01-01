import { MedusaError, serializeError } from "@medusajs/framework/utils";
import { ConnectorBusyError } from "../connector-lock";
import { StockChangedError } from "../stock-edit-check";
import { StockBusyError } from "../stock-lock";
import {
  ALREADY_WORKING,
  handleError,
  hasNul,
  MAX_LEVELS,
  MAX_PARTS,
  hasValidPath,
  noNulCharacter,
  overLimits,
  TOO_MANY_LEVELS,
  TOO_MANY_PARTS,
  UNREADABLE_TEXT,
  withinLimits,
} from "../plain-path";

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

describe("levels and parts in a body", () => {
  const nest = (levels: number, wrap: (inner: unknown) => unknown, core: unknown = "x") => {
    let body = core;
    for (let i = 0; i < levels; i++) body = wrap(body);
    return body;
  };
  const wraps: ((inner: unknown) => unknown)[] = [
    (inner) => [inner],
    (inner) => ({ a: 1, metadata: inner, z: null }),
  ];

  it.each(wraps)("accepts up to the limit and refuses one more (%#)", (wrap) => {
    expect(overLimits(nest(MAX_LEVELS, wrap))).toBeUndefined();
    expect(overLimits(nest(MAX_LEVELS + 1, wrap))).toBe(TOO_MANY_LEVELS);
    expect(overLimits(nest(100_000, wrap))).toBe(TOO_MANY_LEVELS);
  });

  it("accepts every flat body, and JSON as text", () => {
    const text = JSON.stringify(nest(1500, wraps[0]!));
    for (const body of [undefined, null, "", "text", {}, [], { metadata: { text } }]) {
      expect(overLimits(body)).toBeUndefined();
    }
    const prices = Array.from({ length: 50 }, () => ({ currency_code: "bdt", amount: 5000 }));
    const product = (_: unknown, i: number) => ({ id: `prod_${i}`, variants: [{ prices }] });
    expect(overLimits({ update: Array.from({ length: 1000 }, product) })).toBeUndefined();
  });

  it.each([
    ["items of one list", (n: number) => Array.from({ length: n }, () => 1)],
    ["lists in a list", (n: number) => Array.from({ length: n }, () => [])],
    [
      "fields of one object",
      (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, 1])),
    ],
    // Each list holds its own item: two parts.
    ["parts on two levels", (n: number) => Array.from({ length: n / 2 }, () => [1])],
  ])("%s: accepts up to the limit and refuses more", (_, body) => {
    expect(overLimits(body(MAX_PARTS))).toBeUndefined();
    expect(overLimits(body(MAX_PARTS + 2))).toBe(TOO_MANY_PARTS);
  });

  it.each(["/admin/products", "/store/carts", "/auth/user/emailpass", "/hooks/couriers/x"])(
    "%s: answers 400",
    (originalUrl) => {
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
      const next = jest.fn();
      const send = (body: unknown) =>
        withinLimits({ originalUrl, body } as never, res as never, next);
      send(nest(MAX_LEVELS + 1, wraps[1]!));
      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ type: "invalid_data", message: TOO_MANY_LEVELS });
      send(Array.from({ length: MAX_PARTS + 1 }, () => 1));
      expect(next).not.toHaveBeenCalled();
      expect(res.json).toHaveBeenLastCalledWith({ type: "invalid_data", message: TOO_MANY_PARTS });
      send({ name: "x" });
      expect(next).toHaveBeenCalledTimes(1);
    },
  );
});

describe("half of a character pair", () => {
  const passes = (originalUrl: string, body: unknown) => {
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    const next = jest.fn();
    noNulCharacter({ originalUrl, url: originalUrl, body } as never, res as never, next);
    return next.mock.calls.length === 1;
  };

  it("is refused in what staff send, in values and keys; a whole emoji is fine", () => {
    for (const path of ["/admin/brands", "/ADMIN/brands?x=1"]) {
      expect(passes(path, { name: "a\ud800b" })).toBe(false);
      expect(passes(path, { deep: [{ "a\udc00": 1 }] })).toBe(false);
      expect(passes(path, { name: "\ud83d\ude00 ক্যামেরা" })).toBe(true);
    }
  });

  it.each([
    ["/admin/reviews/rev_1", "reply"],
    ["/admin/questions/q_1", "answer"],
    ["/admin/returns/return_1/notice", "message"],
  ])("is refused in a field with its own rule for NUL too: %s", (path, field) => {
    expect(passes(path, { [field]: "a\ud800b" })).toBe(false);
    expect(passes(path, { [field]: "a\0b" })).toBe(true);
  });

  it("does not stop a customer", () => {
    expect(passes("/store/contact", { message: "cut \ud83d" })).toBe(true);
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
    ["/auth/user/emailpass/register", "email"],
    ["/auth/customer/phonepass", "identifier"],
    ["/auth/customer/phonepass/reset-password", "identifier"],
  ])("%s: %s is left to the route, every other field is checked", (path, field) => {
    expect(passes(path, { [field]: "a\0b" })).toBe(true);
    expect(passes(path, { [field]: "a", other: "a\0b" })).toBe(false);
    expect(passes("/store/contact", { [field]: "a\0b" })).toBe(false);
  });
});

describe("database errors in an answer", () => {
  const answer = (err: unknown) => {
    const logs: string[] = [];
    const log = (m: unknown) => logs.push(m instanceof Error ? m.message : String(m));
    const out: { status?: number; body?: { message?: string } } = {};
    const res = {
      status: (s: number) => ((out.status = s), res),
      json: (b: object) => ((out.body = b), res),
    };
    const scope = { resolve: () => ({ info: log, error: log, warn: log }) };
    const req = { method: "POST", originalUrl: "/auth/x?email=a", url: "/auth/x", scope };
    handleError(err as never, req as never, res as never, () => undefined);
    return { ...out, logs: logs.join("\n") };
  };
  const sql = `select "p"."id" from "public"."provider_identity" as "p" where "p"."entity_id" = 'who@shop.test'`;

  it("a text that cannot be stored is a 400, whatever the error was wrapped in", () => {
    for (const err of [
      new MedusaError(
        MedusaError.Types.UNAUTHORIZED,
        `${sql} - invalid byte sequence for encoding "UTF8": 0x00`,
      ),
      Object.assign(new Error("x"), { code: "22P05" }),
      Object.assign(new Error(`${sql} - invalid message format`), { code: "08P01" }),
      // The detail can also be a field of its own.
      Object.assign(new Error("invalid input syntax for type json"), {
        code: "22P02",
        detail: "Unicode low surrogate must follow a high surrogate.",
      }),
      ...["low surrogate must follow a high", "high surrogate must not follow a high"].map((why) =>
        Object.assign(
          new Error(
            `${sql} - invalid input syntax for type json\n - detail: Unicode ${why} surrogate.`,
          ),
          { code: "22P02" },
        ),
      ),
    ]) {
      const r = answer(err);
      expect(r.status).toBe(400);
      expect(r.body!.message).toBe(UNREADABLE_TEXT);
      expect(r.logs).not.toContain("who@shop.test");
    }
  });

  it("any other database statement is a plain 500; the log keeps the reason only", () => {
    const r = answer(new MedusaError(MedusaError.Types.DB_ERROR, `${sql} - too many clients`));
    expect(r.status).toBe(500);
    expect(r.body!.message).toBe("An unknown error occurred.");
    expect(r.logs).toContain("too many clients");
    expect(r.logs).not.toMatch(/select|who@shop\.test/);
  });

  it("the log never holds the row or the values of a failed statement", () => {
    const update = `update "public"."cart" set "note" = 'it''s - detail: who@shop.test - x' where 1`;
    for (const detail of [
      "Failing row contains (cus_1, who@shop.test, 01712345678).",
      "Failing row contains (cus_1, Flat 2 - detail: who@shop.test - it's).",
    ]) {
      const why = 'new row violates check constraint "c"';
      const r = answer(new Error(`${update} - ${why}\n - detail: ${detail}`));
      expect(r.status).toBe(500);
      expect(r.logs).toContain(why);
      expect(r.logs).not.toMatch(/who@shop|cus_1|01712345678|Failing row|update "/);
    }
  });

  it("our own SQL without quoted names is a plain 500; a value at the end is not logged", () => {
    const why = 'invalid input syntax for type uuid: "who@shop.test"';
    const err = new Error(`select * from cart where id = $1 - ${why}`);
    const r = answer(Object.assign(err, { code: "22P02" }));
    expect(r.status).toBe(500);
    expect(r.body!.message).toBe("An unknown error occurred.");
    expect(r.logs).toContain("invalid input syntax for type uuid");
    expect(r.logs).not.toMatch(/who@shop|select/);
    // A duplicate keeps core's answer.
    const twice = { code: "23505", table: "cart", detail: "Key (id)=(1) already exists." };
    const dup = Object.assign(new Error("insert into cart (id) values ($1) - duplicate"), twice);
    expect(answer(dup).status).toBe(422);
  });

  it("an answer below 500 keeps its status, and the log has no statement (issue 2142)", () => {
    const write = `update "cart" set "email" = 'who@shop.test'`;
    const from = (code: string, why: string, fields: object = {}) =>
      answer(serializeError(Object.assign(new Error(`${write} - ${why}`), { code, ...fields })));
    const busy = from("40001", "could not serialize access due to concurrent update");
    expect([busy.status, busy.body!.message]).toEqual([
      409,
      expect.stringContaining("conflicted with another request"),
    ]);
    const taken = from("23505", 'duplicate key value violates unique constraint "u"', {
      table: "cart",
      detail: "Key (email)=(who@shop.test) already exists.",
    });
    expect(taken.status).toBe(422);
    for (const [r, code] of [
      [busy, "40001"],
      [taken, "23505"],
    ] as const) {
      expect(r.logs).toContain(`Database error ${code}, table cart: `);
      expect(r.logs).not.toMatch(/who@shop|update "/);
    }
  });

  it("a text about our servers is a plain 500 and an error in the log, whatever its type", () => {
    for (const text of [
      "connect ECONNREFUSED 127.0.0.1:5432",
      `Could not verify: ${sql} - refused`,
    ]) {
      const r = answer(new MedusaError(MedusaError.Types.UNAUTHORIZED, text));
      expect([r.status, r.body!.message]).toEqual([500, "An unknown error occurred."]);
      expect(r.logs).not.toBe("");
      expect(r.logs).not.toMatch(/who@shop|select/);
    }
    const wrong = new MedusaError(MedusaError.Types.UNAUTHORIZED, "Invalid email or password");
    expect([answer(wrong).status, answer(wrong).body!.message]).toEqual([401, wrong.message]);
  });

  it("our own text stays when a database error caused it; the log has the cause", () => {
    const cause = Object.assign(new Error(`${sql} - canceling statement`), { code: "57014" });
    for (const [type, status] of [
      [MedusaError.Types.UNEXPECTED_STATE, 500],
      [MedusaError.Types.NOT_ALLOWED, 400],
    ] as const) {
      const err = Object.assign(new MedusaError(type, "The package could not be priced."), {
        cause,
      });
      const r = answer(err);
      expect([r.status, r.body!.message]).toEqual([status, "The package could not be priced."]);
      expect(r.logs).toBe("Database error 57014, table provider_identity: canceling statement");
    }
  });

  it("other errors keep Medusa's answer", () => {
    const text = "Select a date from the list - it is needed";
    const stock = 'Update "Main" stock - location not found';
    expect(answer(new MedusaError(MedusaError.Types.NOT_FOUND, stock)).status).toBe(404);
    const r = answer(
      new MedusaError(MedusaError.Types.INVALID_DATA, "Update the cart - it is old"),
    );
    expect(r.status).toBe(400);
    expect(r.body!.message).toBe("Update the cart - it is old");
    expect(answer(new MedusaError(MedusaError.Types.NOT_FOUND, "No such cart")).status).toBe(404);
    expect(answer(new MedusaError(MedusaError.Types.INVALID_DATA, text)).body!.message).toBe(text);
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
