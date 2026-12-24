/** PostgreSQL's code for what went wrong (SQLSTATE), e.g. 22021. */
const SQLSTATE = /^[\dA-Z]{5}$/;
/** knex puts the statement, with its values, in front of every error of a query. */
const STATEMENT = /^\s*(?:select|insert|update|delete|with)\b[\s\S]* - /i;
/** The table a statement is about. Nothing is read behind the first text value. */
const TABLE =
  /^\s*(?:insert into|update|delete from|select [^']*? from)\s+(?:"?public"?\.)?"?([a-z_\d]+)"?/i;

type Raised = { code?: unknown; severity?: unknown; table?: unknown } & Error;

const isDatabaseError = (err: unknown): err is Raised => {
  if (!(err instanceof Error)) return false;
  const { code, severity } = err as Raised;
  return (
    (typeof severity === "string" && typeof code === "string" && SQLSTATE.test(code)) ||
    STATEMENT.test(err.message)
  );
};

/**
 * An error of the database, or one caused by it, as the log may have it: the code, the table and
 * where in our code it came from. The statement and its values are left out, because they are what
 * a customer typed. Null for any other error.
 */
export function databaseErrorForLog(err: unknown): Error | null {
  let raised = err;
  for (let depth = 0; depth < 4 && raised instanceof Error; depth++, raised = raised.cause) {
    if (!isDatabaseError(raised)) continue;
    const { code, table } = raised;
    const from = typeof table === "string" ? table : TABLE.exec(raised.message)?.[1];
    const out = new Error(
      `Database error ${typeof code === "string" ? code : "without a code"}${from ? `, table ${from}` : ""}`,
    );
    out.name = raised.name;
    const calls = (raised.stack ?? "").split("\n").filter((line) => /^\s+at .+:\d+\)?$/.test(line));
    out.stack = [`${out.name}: ${out.message}`, ...calls].join("\n");
    return out;
  }
  return null;
}
