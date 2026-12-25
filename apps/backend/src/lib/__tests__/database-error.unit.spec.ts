import { serializeError } from "@medusajs/framework/utils";
import {
  databaseErrorForLog,
  isInternalText,
  isUnstorableText,
  safeForLog,
} from "../database-error";
import { redact } from "../error-tracking";

const failed = (statement: string, reason: string, fields: object = {}) =>
  Object.assign(new Error(`${statement} - ${reason}`), fields);
const pg = { severity: "ERROR", code: "23514" };
const insert = `insert into "cart" ("name") values ('Rahim')`;

describe("an error of the database, as the log has it", () => {
  it.each([
    [`insert into "customer" ("name") values ('Rahim')`, pg, " 23514, table customer"],
    [`insert into "public"."cart" ("name") values ('Rahim')`, pg, " 23514, table cart"],
    [`update "customer" set "name" = 'Rahim'`, pg, " 23514, table customer"],
    [`select "id" from "cart" where "name" = 'Rahim'`, pg, " 23514, table cart"],
    [`select 'Rahim from Dhaka' as x`, pg, " 23514"],
    [`with x as (select 'Rahim') select 1 from x`, { ...pg, table: "cart" }, " 23514, table cart"],
    [`update cart set name = 'Rahim'`, { code: "57014" }, " 57014, table cart"],
    // The connection ended meanwhile: no code, but knex still puts the statement in front.
    [insert, {}, ", table cart"],
  ])("%s", (statement, fields, expected) => {
    const err = failed(statement, "refused", { ...fields, detail: "Failing row: (Rahim)" });
    const logged = databaseErrorForLog(err)!;
    expect(logged.message).toBe(`Database error${expected}: refused`);
    expect(logged.stack).toContain("database-error.unit.spec");
    expect(`${logged.stack} ${JSON.stringify(logged)}`).not.toMatch(/Rahim|values|Dhaka/);
  });

  it("finds it behind another error, and in the plain object that a workflow makes of one", () => {
    const err = failed(insert, "refused", pg);
    const plain = serializeError(err);
    expect(plain).not.toBeInstanceOf(Error);
    for (const entry of [
      plain,
      new Error("The step failed", { cause: err }),
      new Error("The step failed", { cause: plain }),
      serializeError(new Error("The step failed", { cause: plain })),
    ]) {
      const logged = databaseErrorForLog(entry)!;
      expect(logged).toBeInstanceOf(Error);
      expect(logged.message).toBe("Database error 23514, table cart: refused");
      expect(logged.stack).not.toMatch(/Rahim/);
    }
  });

  it.each([
    ['invalid input syntax for type uuid: "Rahim - a"', 'invalid input syntax for type uuid: "…"'],
    ['value "Rahim - 1" is out of range for type integer', 'value "…"'],
    ['violates check "c"\n - detail: Failing row contains (Rahim - x).', 'violates check "c"'],
  ])("the reason has no value in it: %s", (why, expected) => {
    expect(databaseErrorForLog(failed(insert, why, pg))!.message).toBe(
      `Database error 23514, table cart: ${expected}`,
    );
  });

  it("leaves every other error alone", () => {
    for (const err of [
      new Error("Something - else"),
      new Error("Update the cart - it is old"),
      new Error("Select a date from the list - it is needed"),
      new Error('Update "Main" stock - location not found'),
      Object.assign(new Error("connect failed"), { code: "ECONNREFUSED" }),
      Object.assign(new Error("closed"), { code: "EPIPE" }),
      { name: "x" },
      "text",
      undefined,
    ]) {
      expect(databaseErrorForLog(err)).toBeNull();
    }
  });
});

describe("a line of text for the log", () => {
  it.each([
    // The forms in which Medusa's jobs and events, and our own jobs, quote an error.
    ["Scheduled job prune failed with error: ", insert],
    ["Subscriber error: Error: ", `update "cart" set "n" = 'Rahim: a - b'`],
    ["[seo] issues report failed: ", `select "n" from "cart" where "n" = 'Rahim'`],
    ["", `delete from cart where n = 'Rahim'`],
    ["[404 log] prune failed: ", `select count(*) from cart where n = 'Rahim'`],
    ["[a] 1: select one: ", `insert into cart (n) values ('Rahim')`],
  ])("%s…", (before, statement) => {
    const line = `${before}${statement} - refused\n - detail: Failing row contains (Rahim).`;
    expect(safeForLog(line)).toBe(`${before}Database error, table cart: refused`);
  });

  it("after a line break too, and in the message of another error", () => {
    expect(safeForLog(`Two failed:\n${insert} - refused`)).toBe(
      "Two failed:\nDatabase error, table cart: refused",
    );
    const logged = safeForLog(new Error(`Could not verify: ${insert} - refused`)) as Error;
    expect(logged.message).toBe("Could not verify: Database error, table cart: refused");
    expect(logged.stack).toContain("database-error.unit.spec");
    expect(logged.stack).not.toMatch(/Rahim/);
  });

  it("behind plain words, inside quotes, and cut off before its reason", () => {
    const cases = [
      [`Could not save ${insert} - refused`, "Could not save Database error, table cart: refused"],
      [`Step "${insert} - refused`, 'Step "Database error, table cart: refused'],
      // Cut off inside a value that has a dash.
      [`failed: insert into "cart" ("n") values ('x - Rahim`, "failed: Database error, table cart"],
      [`failed: update cart set n = 'Rahim`, "failed: Database error, table cart"],
    ];
    for (const [line, expected] of cases) expect(safeForLog(line)).toBe(expected);
  });

  it("a long text is cut, says so, and shows no half email", () => {
    const line = "x ".repeat(2492) + "rahim@shop.test and more ".repeat(9);
    const logged = safeForLog(line) as string;
    expect(logged.length).toBeLessThan(5_010);
    expect(logged).toMatch(/… \(cut\)$/);
    expect(redact(logged)).toMatch(/x \[email\] … \(cut\)$/);
    const long = `failed: select n from cart where n in (${"'Rahim', ".repeat(5_000)}'x') - refused`;
    expect(safeForLog(long)).toBe("failed: Database error, table cart: refused");
  });

  it.each([
    ["many starts", ": select ".repeat(11_000) + " - x"],
    ["line breaks", "\n".repeat(100_000) + " - x"],
    ["one letter", "a".repeat(100_000)],
    ["one digit", "1".repeat(100_000)],
  ])("an odd long text takes no time: %s", (_name, text) => {
    const start = performance.now();
    redact(safeForLog(text) as string);
    redact(text);
    safeForLog(new Error(text));
    isInternalText(text);
    // Some 50 ms; without the limit it was seconds.
    expect(performance.now() - start).toBeLessThan(1_000);
  });

  it("other lines and entries stay as they are", () => {
    const err = new Error("Something - else");
    for (const entry of [
      "[seo] failed: update the key - see the guide",
      "[seo] failed: Select a date from the list - it is needed",
      "3 sent - 1 left",
      'Could not update stock from "Main" - not found',
      'Please select "Main" as the location',
      err,
      7,
    ]) {
      expect(safeForLog(entry)).toBe(entry);
    }
  });
});

it("a text the database cannot store is known behind another error too", () => {
  const err = Object.assign(new Error("x"), { code: "22P05" });
  expect(isUnstorableText(new Error("The step failed", { cause: serializeError(err) }))).toBe(true);
  expect(isUnstorableText(failed(insert, "refused", pg))).toBe(false);
  expect(isUnstorableText("text")).toBe(false);
});

it("words about our own servers are not for an answer; a refusal is", () => {
  for (const text of [
    "Knex: Timeout acquiring a connection. The pool is probably full.",
    "connect ECONNREFUSED 127.0.0.1:5432",
    "getaddrinfo ENOTFOUND db",
    'password authentication failed for user "shop"',
    "Connection terminated unexpectedly",
    "sorry, too many clients already",
    "terminating connection due to administrator command",
    "Reached the max retries per request limit (which is 20).",
    `Could not verify: ${insert} - refused`,
  ]) {
    expect([text, isInternalText(text)]).toEqual([text, true]);
  }
  for (const text of [
    "Invalid email or password",
    "Authentication failed",
    "Please connect your Google account first",
    "Too many requests. Try later.",
    "Customer with email: a@shop.test, already exists.",
    undefined,
  ]) {
    expect([text, isInternalText(text)]).toEqual([text, false]);
  }
});
