/** PostgreSQL's code for what went wrong (SQLSTATE), e.g. 22021. */
const SQLSTATE = /^[\dA-Z]{5}$/;
/** knex puts the statement, with its values, in front of every error of a query. */
const STATEMENT = /^\s*(?:select|insert|update|delete|with)\b[\s\S]* - /i;
/** The table a statement is about. Nothing is read behind the first text value. */
const TABLE =
  /^\s*(?:insert into|update|delete from|select [^']*? from)\s+(?:"?public"?\.)?"?([a-z_\d]+)"?/i;

/** A statement inside a longer line, e.g. "[seo] report failed: insert into …". */
const STATEMENT_IN_LINE =
  /(^|: )\s*((?:insert\s+into|delete\s+from|select)\s|update\s+\S+\s+(?:as\s+\S+\s+)?set\s|with\s+(?:recursive\s+)?\S+\s+as\s)[\s\S]* - [\s\S]*$/i;

type Raised = { code?: unknown; severity?: unknown; table?: unknown } & Error;

/** An error, or what a workflow makes of one: a plain object with the same fields. */
const isErrorLike = (err: unknown): err is Raised =>
  !!err && typeof err === "object" && typeof (err as Error).message === "string";

const isDatabaseError = (err: Raised) => {
  const { code, severity } = err;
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
  for (let depth = 0; depth < 4 && isErrorLike(raised); depth++, raised = raised.cause) {
    if (!isDatabaseError(raised)) continue;
    const { code, table } = raised;
    const from = typeof table === "string" ? table : TABLE.exec(raised.message)?.[1];
    const out = new Error(
      `Database error ${typeof code === "string" ? code : "without a code"}${from ? `, table ${from}` : ""}`,
    );
    if (typeof raised.name === "string") out.name = raised.name;
    const calls = String(raised.stack ?? "")
      .split("\n")
      .filter((line) => /^\s+at .+:\d+\)?$/.test(line));
    out.stack = [`${out.name}: ${out.message}`, ...calls].join("\n");
    return out;
  }
  return null;
}

/** Whatever is about to be logged, an error or a line of text, without a statement and its values. */
export function safeForLog<T>(entry: T): T | Error | string {
  if (typeof entry !== "string") return databaseErrorForLog(entry) ?? entry;
  return entry.replace(STATEMENT_IN_LINE, (line: string, before: string) => {
    const table = TABLE.exec(line.slice(before.length))?.[1];
    return `${before}Database error${table ? `, table ${table}` : ""}`;
  });
}
