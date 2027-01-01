/**
 * What may be logged of a failure that can come from the database (issue 2388): the Postgres
 * code (such as `23505`) or the error's name. Never the message: knex puts the SQL with its bound
 * values (customer emails, phone numbers) into it, and Medusa's pg loader does not pass knex
 * `compileSqlOnError: false`.
 */
export const failureOf = (err: unknown) => {
  const e = err as { code?: unknown; name?: unknown } | null;
  return typeof e?.code === "string" ? e.code : typeof e?.name === "string" ? e.name : "unknown";
};
