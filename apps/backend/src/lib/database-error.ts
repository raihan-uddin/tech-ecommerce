// knex puts the statement, with its values, in front of every error of a query, and MikroORM adds
// the database's "- detail:", which can hold a whole row. Neither may reach the log or an answer:
// they are what a customer typed.

/** PostgreSQL's code for what went wrong (SQLSTATE), e.g. 22021. */
const SQLSTATE = /^[\dA-Z]{5}$/;
const VERB = /^\s*(?:select|insert\s+into|update|delete\s+from|with)\s/i;
const QUOTED_NAME = /\s(?:from|into|set|update)\s+"/i;
/** Our own SQL has no quoted names. In a line of text only its form tells it from a sentence. */
const PLAIN_SQL =
  /^\s*(?:insert\s+into\s+\S+\s*(?:\(|select\s)|update\s+\S+(?:\s+(?:as\s+)?\w+)?\s+set\s|delete\s+from\s|select\s[^]*?\sfrom\s|with\s+(?:recursive\s+)?\w+\s+as\s)/;
/** Where a statement may start in a line of text, e.g. "[seo] report failed: insert into …". */
const STARTS = /(?:^|: )(?=\s*(?:select|insert|update|delete|with)\s)/gi;
/** The table a statement is about. Nothing is read behind the first text value. */
const TABLE =
  /^\s*(?:insert into|update|delete from|select [^']*? from)\s+(?:"?public"?\.)?"?([a-z_\d]+)"?/i;

type Raised = { code?: unknown; severity?: unknown; table?: unknown } & Error;

/** An error, or what a workflow makes of one: a plain object with the same fields. */
const isErrorLike = (err: unknown): err is Raised =>
  !!err && typeof err === "object" && typeof (err as Error).message === "string";

const isState = (code: unknown): code is string => typeof code === "string" && SQLSTATE.test(code);

const isDatabaseError = ({ code, severity, message }: Raised) =>
  (typeof severity === "string" && isState(code)) ||
  (VERB.test(message) && message.includes(" - ") && (QUOTED_NAME.test(message) || isState(code)));

/** Why it failed, in the database's words: without the statement, the row and the values. */
function reasonOf(message: string): string {
  const text = message
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/\s- (?:detail|hint):[^]*$/i, "")
    // `invalid input syntax for type uuid: "…"`, `value "…" is out of range`: what was sent.
    .replace(/(: |\bvalue )"[^]*$/, '$1"…"');
  const start = text.lastIndexOf(" - ");
  return (start < 0 ? (VERB.test(text) ? "" : text) : text.slice(start + 3)).trim().slice(0, 200);
}

function describe(message: string, code?: unknown, table?: unknown): string {
  const from = typeof table === "string" ? table : TABLE.exec(message)?.[1];
  const reason = reasonOf(message);
  return `Database error${typeof code === "string" ? ` ${code}` : ""}${from ? `, table ${from}` : ""}${reason ? `: ${reason}` : ""}`;
}

/**
 * An error of the database, or one caused by it, as the log may have it: the code, the table, the
 * reason and where in our code it came from. Null for any other error.
 */
export function databaseErrorForLog(err: unknown): Error | null {
  let raised = err;
  for (let depth = 0; depth < 4 && isErrorLike(raised); depth++, raised = raised.cause) {
    if (!isDatabaseError(raised)) continue;
    const out = new Error(describe(raised.message, raised.code, raised.table));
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
  for (const { index, 0: before } of entry.matchAll(STARTS)) {
    const at = index + before.length;
    const statement = entry.slice(at);
    if (!statement.includes(" - ")) break;
    if (QUOTED_NAME.test(` ${statement}`) || PLAIN_SQL.test(statement)) {
      return entry.slice(0, at) + describe(statement);
    }
  }
  return entry;
}

/** PostgreSQL's words for a text it cannot store: a NUL character, or half a pair in JSON. */
const UNSTORABLE =
  /invalid byte sequence for encoding|unsupported Unicode escape sequence|invalid message format|Unicode (low|high) surrogate/i;

/** Whether the database refused a text because of a character it cannot store. */
export function isUnstorableText(err: unknown): boolean {
  let raised = err;
  for (let depth = 0; depth < 4 && raised && typeof raised === "object"; depth++) {
    const { code, message, detail, cause } = raised as Record<string, unknown>;
    if (code === "22021" || code === "22P05" || UNSTORABLE.test(`${message} ${detail}`))
      return true;
    raised = cause;
  }
  return false;
}
