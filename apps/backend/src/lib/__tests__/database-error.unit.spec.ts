import { databaseErrorForLog } from "../database-error";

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
