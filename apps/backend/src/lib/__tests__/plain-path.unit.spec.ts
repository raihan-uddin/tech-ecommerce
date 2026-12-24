import { MedusaError } from "@medusajs/framework/utils";
import { ConnectorBusyError } from "../connector-lock";
import { StockChangedError } from "../stock-edit-check";
import { StockBusyError } from "../stock-lock";
import { ALREADY_WORKING, handleError, hasValidPath } from "../plain-path";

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
      expect(r.body!.message).toBe("The request has a character that is not allowed");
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
