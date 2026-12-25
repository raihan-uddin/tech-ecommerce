import { databaseErrorForLog, safeForLog } from "../database-error";

const failed = (statement: string, reason: string, fields: object = {}) =>
  Object.assign(new Error(`${statement} - ${reason}`), fields);
const pg = { severity: "ERROR", code: "23514" };

describe("an error of the database, as the log has it", () => {
  it.each([
    [`insert into "customer" ("name") values ('Rahim')`, pg, "23514, table customer"],
    [`insert into "public"."cart" ("name") values ('Rahim')`, pg, "23514, table cart"],
    [`update "customer" set "name" = 'Rahim'`, pg, "23514, table customer"],
    [`select "id" from "cart" where "name" = 'Rahim'`, pg, "23514, table cart"],
    [`select 'Rahim from Dhaka' as x`, pg, "23514"],
    [`with x as (select 'Rahim') select 1 from x`, { ...pg, table: "cart" }, "23514, table cart"],
    // The connection ended meanwhile: no code, but knex still puts the statement in front.
    [`insert into "cart" ("name") values ('Rahim')`, {}, "without a code, table cart"],
  ])("%s", (statement, fields, expected) => {
    const err = failed(statement, "refused", { ...fields, detail: "Failing row: (Rahim)" });
    const logged = databaseErrorForLog(err)!;
    expect(logged.message).toBe(`Database error ${expected}`);
    expect(logged.stack).toContain("database-error.unit.spec");
    expect(`${logged.stack} ${JSON.stringify(logged)}`).not.toMatch(/Rahim|values|Dhaka/);
  });

  it("finds it behind another error", () => {
    const cause = failed(`insert into "cart" ("name") values ('Rahim')`, "refused", pg);
    expect(databaseErrorForLog(new Error("The step failed", { cause }))?.message).toBe(
      "Database error 23514, table cart",
    );
  });

  it("knows the plain object that a workflow makes of an error", () => {
    const { message, stack } = failed(`insert into "cart" ("name") values ('Rahim')`, "refused");
    const logged = databaseErrorForLog({ name: "CheckError", message, stack, ...pg })!;
    expect(logged).toBeInstanceOf(Error);
    expect([logged.name, logged.message]).toEqual([
      "CheckError",
      "Database error 23514, table cart",
    ]);
    expect(logged.stack).not.toMatch(/Rahim/);
  });

  it.each([
    [
      `[seo] failed: insert into "cart" ("n") values ('Rahim: a - b') - refused\n - detail: (Rahim)`,
    ],
    [`Subscriber error: Error: update "cart" set "n" = 'Rahim' - refused`],
    [`select "n" from "cart" where "n" = 'Rahim' - refused`],
  ])("takes it out of a line of text: %s", (line) => {
    expect(safeForLog(line)).toMatch(
      /^(\[seo\] failed: |Subscriber error: Error: )?Database error, table cart$/,
    );
  });

  it("other lines and entries stay as they are", () => {
    const err = new Error("Something - else");
    for (const entry of [
      "[seo] failed: update the key - see the guide",
      "3 sent - 1 left",
      err,
      7,
    ]) {
      expect(safeForLog(entry)).toBe(entry);
    }
  });

  it("leaves every other error alone", () => {
    for (const err of [
      new Error("Something - else"),
      Object.assign(new Error("connect failed"), { code: "ECONNREFUSED" }),
      Object.assign(new Error("closed"), { code: "EPIPE" }),
      "text",
      undefined,
    ]) {
      expect(databaseErrorForLog(err)).toBeNull();
    }
  });
});
