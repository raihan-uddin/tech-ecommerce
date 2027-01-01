import { ContainerRegistrationKeys, ModulesSdkUtils } from "@medusajs/framework/utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import pruneNotFoundLogJob from "../../jobs/prune-not-found-log";
import { failureOf } from "../db-failure";

/**
 * Issue 2388: knex puts a failed query's SQL with its bound values into the error's message, and
 * Medusa's pg loader opens the connection without `compileSqlOnError: false`. A catch block logs
 * only the Postgres code or the error's name.
 */
describe("a failed query in the log (issue 2388)", () => {
  const email = "rahim@shop.test";
  // The same knex set-up as Medusa's pg loader (pgConnectionLoader → createPgConnection).
  const pg = ModulesSdkUtils.createPgConnection({
    clientUrl: process.env.DATABASE_URL!,
    schema: "public",
  });
  const failing = () => pg.raw(`select ?::int as n`, [email]);

  afterAll(() => pg.destroy());

  it("the error's message has the bound value; its code does not", async () => {
    const err = await failing().catch((e: unknown) => e);
    expect((err as Error).message).toContain(email);
    expect(failureOf(err)).toBe("22P02");
  });

  it("a job's catch block logs the code, not the value", async () => {
    const lines: string[] = [];
    const log = (line: string) => void lines.push(line);
    const container = {
      resolve: (key: string) =>
        key === ContainerRegistrationKeys.PG_CONNECTION
          ? { raw: failing }
          : { info: log, warn: log, error: log },
    } as unknown as MedusaContainer;
    await pruneNotFoundLogJob(container);
    expect(lines).toEqual(["[404 log] prune failed: 22P02"]);
  });

  it("without a code, the error's name; never the message", () => {
    expect(failureOf(new TypeError(`bad ${email}`))).toBe("TypeError");
    expect(failureOf({ message: email })).toBe("unknown");
    expect(failureOf(null)).toBe("unknown");
    expect(failureOf(`text ${email}`)).toBe("unknown");
  });
});
