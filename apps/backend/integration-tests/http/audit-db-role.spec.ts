import { readFileSync } from "node:fs";
import { join } from "node:path";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { recordAudits } from "../../src/lib/audit/record";
import { Migration20261219090000 } from "../../src/modules/audit-log/migrations/Migration20261219090000";

jest.setTimeout(180 * 1000);

// Issue 669: the audit log owned by `audit_owner`, the app role limited to INSERT and SELECT
// (infra/postgres/audit-owner.sql, run by deploy.sh as the superuser), and the hash chain
// (migration Migration20261219090000). The throwaway test database stands in for production: a
// fresh role plays the app, and owns the database as `medusa` does in production (so it is the
// owner of schema public too, the case the drop guard is for).
const SQL_DIR = join(__dirname, "../../../../infra/postgres");
const setupSql = readFileSync(join(SQL_DIR, "audit-owner.sql"), "utf8");
const releaseSql = readFileSync(join(SQL_DIR, "audit-owner-release.sql"), "utf8");

type Trx = {
  raw: (sql: string, bindings?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};
type Pg = Trx & { transaction: <T>(fn: (trx: Trx) => Promise<T>) => Promise<T> };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ getContainer }) => {
    describe("audit log DB role and hash chain (issue 669)", () => {
      const app = `audit_app_${Date.now().toString(36)}`;
      let pg: Pg;
      let database: string;
      let superuser: string;

      /** Runs `sql` as the superuser with the app role's name set, in one transaction. */
      const asSuperuser = (sql: string) =>
        pg.transaction(async (trx) => {
          await trx.raw(`select set_config('technova.audit_app_role', ?, true)`, [app]);
          await trx.raw(sql);
        });
      /** Runs `sql` as the app role (in one transaction that is then rolled back on error). */
      const asApp = (sql: string, bindings?: unknown[]) =>
        pg.transaction(async (trx) => {
          await trx.raw(`set local role "${app}"`);
          return (await trx.raw(sql, bindings)).rows;
        });
      const insertAsApp = (action: string) =>
        asApp(
          `insert into "audit_entry" ("id", "action", "entity_type", "after") values (?, ?, 'test', ?::jsonb) returning *`,
          [
            `audit_${action}_${Math.random().toString(36).slice(2)}`,
            action,
            JSON.stringify({ n: 1 }),
          ],
        );
      /** A SQL string literal (doubled single quotes), for a function body in a test. */
      const quoteLiteral = (s: string) => `'${s.replace(/'/g, "''")}'`;
      /** The setup as the superuser, returning the WARNINGs it raised (e.g. a re-created function). */
      const setupWarnings = async (): Promise<string[]> => {
        const client = (
          pg as unknown as {
            client: {
              acquireConnection: () => Promise<{
                query: (sql: string, values?: unknown[]) => Promise<unknown>;
                on: (
                  event: "notice",
                  fn: (n: { severity?: string; message: string }) => void,
                ) => void;
                removeAllListeners: (event: string) => void;
              }>;
              releaseConnection: (c: unknown) => Promise<void>;
            };
          }
        ).client;
        const conn = await client.acquireConnection();
        const warnings: string[] = [];
        conn.on("notice", (n) => {
          if (n.severity === "WARNING") warnings.push(n.message);
        });
        try {
          await conn.query("begin");
          await conn.query(`select set_config('technova.audit_app_role', $1, true)`, [app]);
          await conn.query(setupSql);
          await conn.query("commit");
        } catch (e) {
          await conn.query("rollback");
          throw e;
        } finally {
          conn.removeAllListeners("notice");
          await client.releaseConnection(conn);
        }
        return warnings;
      };
      const verify = async () =>
        (await pg.raw(`select * from "audit_entry_verify_chain"()`)).rows as {
          seq: string;
          entry_id: string;
          problem: string;
        }[];

      beforeAll(async () => {
        pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
        superuser = (await pg.raw(`select current_user as su`)).rows[0]!.su as string;
        await pg.raw(`create role "${app}" nologin`);
      });

      // The runner gives every test a fresh copy of the database: make the app role its owner
      // (and so the owner of schema public), as `medusa` is in production.
      beforeEach(async () => {
        database = (await pg.raw(`select current_database() as db`)).rows[0]!.db as string;
        await pg.raw(`alter database "${database}" owner to "${app}"`);
        await pg.raw(`grant usage on schema public to "${app}"`);
      });

      afterAll(async () => {
        // The release hands the database to the app role: give it back before the role goes.
        await asSuperuser(releaseSql);
        await pg.raw(`alter database "${database}" owner to "${superuser}"`);
        await pg.raw(`drop owned by "${app}"`);
        await pg.raw(`drop role "${app}"`);
      });

      it("setup runs twice without change (idempotent) and refuses a missing or superuser app role", async () => {
        await asSuperuser(setupSql);
        await asSuperuser(setupSql);
        const owner = await pg.raw(
          `select pg_get_userbyid(relowner) as owner from pg_class where oid = 'public.audit_entry'::regclass`,
        );
        expect(owner.rows[0]!.owner).toBe("audit_owner");
        const fns = await pg.raw(
          `select p.proname, pg_get_userbyid(p.proowner) as owner from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'audit\\_entry\\_%' order by 1`,
        );
        expect(fns.rows.map((r) => [r.proname, r.owner])).toEqual([
          ["audit_entry_append_only", "audit_owner"],
          ["audit_entry_chain", "audit_owner"],
          ["audit_entry_no_truncate", "audit_owner"],
          ["audit_entry_row_hash", "audit_owner"],
          ["audit_entry_verify_chain", "audit_owner"],
        ]);
        const grants = await pg.raw(
          `select privilege_type from information_schema.role_table_grants where table_name = 'audit_entry' and grantee = ? order by 1`,
          [app],
        );
        expect(grants.rows.map((r) => r.privilege_type)).toEqual(["INSERT", "SELECT"]);
        expect(
          (
            await pg.raw(
              `select evtenabled from pg_event_trigger where evtname = 'technova_audit_no_drop'`,
            )
          ).rows[0]?.evtenabled,
        ).toBe("O");

        await expect(
          pg.transaction(async (trx) => {
            await trx.raw(`select set_config('technova.audit_app_role', 'no_such_role_669', true)`);
            await trx.raw(setupSql);
          }),
        ).rejects.toThrow(/does not exist/);
        await expect(
          pg.transaction(async (trx) => {
            await trx.raw(`select set_config('technova.audit_app_role', ?, true)`, [superuser]);
            await trx.raw(setupSql);
          }),
        ).rejects.toThrow(/superuser/);
      });

      it("the app role can still insert and read entries; the chain is filled by the database", async () => {
        await asSuperuser(setupSql);
        const [row] = await insertAsApp("test.insert");
        expect(row).toMatchObject({ action: "test.insert", entity_type: "test" });
        expect(row!.hash).toMatch(/^[0-9a-f]{64}$/);
        const read = await asApp(`select "id", "hash" from "audit_entry" where "id" = ?`, [
          row!.id,
        ]);
        expect(read).toEqual([{ id: row!.id, hash: row!.hash }]);
        // The Medusa service (the app's own write path) works the same.
        await recordAudits(getContainer(), { user_id: null, role: null }, [
          { action: "test.service", entity_type: "test" },
        ]);
        expect(
          (
            await asApp(
              `select count(*)::int as n from "audit_entry" where "action" = 'test.service'`,
            )
          )[0],
        ).toEqual({ n: 1 });
      });

      it("the app role cannot update, delete, truncate, disable or replace the guards, or drop the log", async () => {
        await asSuperuser(setupSql);
        const [row] = await insertAsApp("test.keep");
        const id = row!.id as string;
        const refused: [string, RegExp][] = [
          [`update "audit_entry" set "action" = 'x' where "id" = '${id}'`, /permission denied/],
          [`delete from "audit_entry" where "id" = '${id}'`, /permission denied/],
          [`truncate "audit_entry"`, /permission denied/],
          [`alter table "audit_entry" disable trigger all`, /must be owner/],
          [`alter table "audit_entry" disable trigger "audit_entry_append_only"`, /must be owner/],
          [`alter table "audit_entry" owner to current_user`, /must be owner/],
          [`set session_replication_role = replica`, /permission denied/],
          [
            `create or replace function "audit_entry_append_only"() returns trigger language plpgsql as $$ begin return old; end $$`,
            /must be owner/,
          ],
          // A grant without the grant option only warns; the update after it is still refused.
          [
            `grant update, delete on "audit_entry" to current_user; update "audit_entry" set "action" = 'x' where "id" = '${id}'`,
            /permission denied/,
          ],
          // Schema public is no longer the app role's, and the event trigger would refuse anyway.
          [`drop table "audit_entry" cascade`, /must be owner|audit log cannot be dropped/],
          [
            `drop function "audit_entry_append_only"() cascade`,
            /must be owner|audit log cannot be dropped/,
          ],
          [
            `drop trigger "audit_entry_append_only" on "audit_entry"`,
            /must be owner|audit log cannot be dropped/,
          ],
          [`alter event trigger technova_audit_no_drop disable`, /must be owner|permission denied/],
          [`drop schema technova_guard cascade`, /must be owner|permission denied/],
        ];
        for (const [sql, error] of refused) {
          const outcome = await asApp(sql).then(
            () => "accepted",
            (e: Error) => e.message,
          );
          expect([sql, outcome]).toEqual([sql, expect.stringMatching(error)]);
        }
        // Even with the test-only truncate switch the app role is refused.
        await expect(
          pg.transaction(async (trx) => {
            await trx.raw(`set local role "${app}"`);
            await trx.raw(`set local technova.audit_allow_truncate = 'on'`);
            await trx.raw(`truncate "audit_entry"`);
          }),
        ).rejects.toThrow(/permission denied/);
        expect(await asApp(`select "action" from "audit_entry" where "id" = ?`, [id])).toEqual([
          { action: "test.keep" },
        ]);
        expect(await verify()).toEqual([]);
      });

      it("hash chain: consecutive, linked, not forgeable by the writer; a changed or removed row is reported", async () => {
        await asSuperuser(setupSql);
        // Several rows in one statement chain in order too.
        await asApp(
          `insert into "audit_entry" ("id", "action", "entity_type") values ('audit_c1', 'test.c', 'test'), ('audit_c2', 'test.c', 'test')`,
        );
        // Values the writer sends for the chain are replaced by the database's own.
        await asApp(
          `insert into "audit_entry" ("id", "action", "entity_type", "chain_seq", "prev_hash", "hash") values ('audit_c3', 'test.c', 'test', 999, 'forged', 'forged')`,
        );
        const rows = (
          await pg.raw(
            `select "id", "chain_seq"::int as seq, "prev_hash", "hash" from "audit_entry" where "id" like 'audit_c%' order by "chain_seq"`,
          )
        ).rows;
        expect(rows.map((r) => r.id)).toEqual(["audit_c1", "audit_c2", "audit_c3"]);
        expect(rows[1]!.seq).toBe((rows[0]!.seq as number) + 1);
        expect(rows[2]!.seq).toBe((rows[1]!.seq as number) + 1);
        expect(rows[1]!.prev_hash).toBe(rows[0]!.hash);
        expect(rows[2]!.prev_hash).toBe(rows[1]!.hash);
        expect(rows[2]!.hash).not.toBe("forged");
        expect(await verify()).toEqual([]);

        // A superuser (the only one left who can) edits a row: the chain reports it.
        const tamper = (sql: string) =>
          pg.transaction(async (trx) => {
            await trx.raw(`alter table "audit_entry" disable trigger "audit_entry_append_only"`);
            await trx.raw(sql);
            await trx.raw(`alter table "audit_entry" enable trigger "audit_entry_append_only"`);
          });
        await tamper(`update "audit_entry" set "action" = 'test.edited' where "id" = 'audit_c2'`);
        expect(await verify()).toEqual([
          {
            seq: String(rows[1]!.seq),
            entry_id: "audit_c2",
            problem: "row changed after it was written",
          },
        ]);
        // A removed row leaves a gap and a broken link.
        await tamper(`delete from "audit_entry" where "id" = 'audit_c2'`);
        expect((await verify()).map((p) => [p.entry_id, p.problem])).toEqual([
          ["audit_c3", "rows missing before this one"],
          ["audit_c3", "link to the previous row does not match"],
        ]);
      });

      it("release (rollback) gives the log back to the app role; setup protects it again", async () => {
        await asSuperuser(setupSql);
        await asSuperuser(releaseSql);
        expect(
          (
            await pg.raw(
              `select pg_get_userbyid(relowner) as owner from pg_class where oid = 'public.audit_entry'::regclass`,
            )
          ).rows[0]!.owner,
        ).toBe(app);
        expect(
          (await pg.raw(`select 1 from pg_event_trigger where evtname = 'technova_audit_no_drop'`))
            .rows,
        ).toEqual([]);
        // Still append-only after the release: the triggers stay.
        const [row] = await insertAsApp("test.released");
        await expect(
          asApp(`update "audit_entry" set "action" = 'x' where "id" = ?`, [row!.id]),
        ).rejects.toThrow(/append-only/);
        await asSuperuser(setupSql);
        await expect(
          asApp(`update "audit_entry" set "action" = 'x' where "id" = ?`, [row!.id]),
        ).rejects.toThrow(/permission denied/);
      });

      // Security review of PR 1446: each attack below worked against the first version.
      describe("review attacks (search_path hijack, CVE-2018-1058 pattern)", () => {
        it("H1: a lookalike pg_event_trigger_dropped_objects() in front of pg_catalog does not open the drop guard", async () => {
          await asSuperuser(setupSql);
          // As the app (database owner): a lookalike that reports nothing dropped.
          const shadow = `create function public.pg_event_trigger_dropped_objects() returns table(object_identity text, object_type text) language sql as $$ select null::text, null::text where false $$`;
          await asApp(shadow);
          // The app role no longer owns schema public, so it cannot drop what it does not own…
          const byApp = await asApp(
            `set local search_path = public, pg_catalog; drop table public.audit_entry cascade`,
          ).then(
            () => "accepted",
            (e: Error) => e.message,
          );
          expect(byApp).toMatch(/must be owner|permission denied|audit log cannot be dropped/);
          // …and the guard ignores the lookalike even for a superuser session that has it first.
          const bySuperuser = await pg
            .transaction(async (trx) => {
              await trx.raw(`set local search_path = public, pg_catalog`);
              await trx.raw(`drop table public.audit_entry cascade`);
            })
            .then(
              () => "accepted",
              (e: Error) => e.message,
            );
          expect(bySuperuser).toMatch(/audit log cannot be dropped/);
          expect(
            (await pg.raw(`select to_regclass('public.audit_entry') is not null as ok`)).rows[0]!
              .ok,
          ).toBe(true);
        });

        it("H1: schema public belongs to the superuser; the app keeps USAGE and CREATE for its own tables", async () => {
          await asSuperuser(setupSql);
          const row = (
            await pg.raw(
              `select pg_get_userbyid(nspowner) as owner, has_schema_privilege(?, 'public', 'USAGE') as usage, has_schema_privilege(?, 'public', 'CREATE') as create from pg_namespace where nspname = 'public'`,
              [app, app],
            )
          ).rows[0]!;
          expect(row).toEqual({ owner: superuser, usage: true, create: true });
          // What a migration does with its own tables still works.
          await asApp(
            `create table public.app_owned_669 (id int); alter table public.app_owned_669 add column x int; drop table public.app_owned_669`,
          );
        });

        it("H2: the app role cannot create or change schemas (a schema named after a superuser would come first in its search_path)", async () => {
          await asSuperuser(setupSql);
          for (const sql of [
            `create schema postgres`,
            `create schema "${superuser}"`,
            `create schema if not exists anything_669`,
            `alter schema public rename to public_669`,
          ]) {
            const outcome = await asApp(sql).then(
              () => "accepted",
              (e: Error) => e.message,
            );
            expect([sql, outcome]).toEqual([
              sql,
              expect.stringMatching(/only a superuser may create or change schemas|must be owner/),
            ]);
          }
          expect(
            (
              await pg.raw(
                `select evtenabled from pg_event_trigger where evtname = 'technova_no_schema_ddl'`,
              )
            ).rows[0]?.evtenabled,
          ).toBe("O");
        });

        it("H2: every audit_entry function has a fixed search_path; a lookalike sha256 in front of pg_catalog cannot forge the chain", async () => {
          await asSuperuser(setupSql);
          const config = (
            await pg.raw(
              `select p.proname, array_to_string(p.proconfig, ';') as config from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'technova_guard') and (p.proname like 'audit\\_entry\\_%' or p.proname = 'no_schema_ddl') order by 1`,
            )
          ).rows;
          expect(config.map((r) => r.proname)).toEqual([
            "audit_entry_append_only",
            "audit_entry_chain",
            "audit_entry_no_drop",
            "audit_entry_no_truncate",
            "audit_entry_row_hash",
            "audit_entry_verify_chain",
            "no_schema_ddl",
          ]);
          for (const r of config) {
            expect([r.proname, r.config]).toEqual([
              r.proname,
              expect.stringMatching(/^search_path=pg_catalog, (public, )?pg_temp$/),
            ]);
          }
          // The app plants a lookalike sha256 in public and puts public first: the stored hash is
          // still the real one, so the chain verifies.
          await asApp(
            `create function public.sha256(bytea) returns bytea language sql as $$ select '\\x00'::bytea $$`,
          );
          await pg.transaction(async (trx) => {
            await trx.raw(`set local role "${app}"`);
            await trx.raw(`set local search_path = public, pg_catalog`);
            await trx.raw(
              `insert into public.audit_entry ("id", "action", "entity_type") values ('audit_shadow', 'test.shadow', 'test')`,
            );
          });
          const stored = (
            await pg.raw(`select "hash" from public.audit_entry where "id" = 'audit_shadow'`)
          ).rows[0]!.hash as string;
          expect(stored).toMatch(/^[0-9a-f]{64}$/);
          expect(stored).not.toBe("00");
          expect(await verify()).toEqual([]);
        });

        it("L1: a second run changes nothing (no catalog writes, so a normal deploy takes no lock)", async () => {
          await asSuperuser(setupSql);
          const state = async () =>
            (
              await pg.raw(
                `select (select xmin::text from pg_class where oid = 'public.audit_entry'::regclass) as tbl, (select xmin::text from pg_namespace where nspname = 'public') as ns, (select string_agg(xmin::text, ',' order by proname) from pg_proc where proname like 'audit\\_entry\\_%') as fns`,
              )
            ).rows[0];
          const before = await state();
          await asSuperuser(setupSql);
          expect(await state()).toEqual(before);
        });

        it("L3: two rows cannot share a chain position", async () => {
          await asSuperuser(setupSql);
          await insertAsApp("test.unique");
          const dup = await pg
            .transaction(async (trx) => {
              await trx.raw(`alter table public.audit_entry disable trigger "audit_entry_chain"`);
              await trx.raw(
                `insert into public.audit_entry ("id", "action", "entity_type", "chain_seq") select 'audit_dup', 'test.dup', 'test', max("chain_seq") from public.audit_entry`,
              );
            })
            .then(
              () => "accepted",
              (e: Error) => e.message,
            );
          expect(dup).toMatch(/duplicate key value violates unique constraint/);
        });
      });

      // Second security review of PR 1446: what the setup adopts. Before the setup, and between a
      // release and the next setup, the app role owns everything; each attack below plants or
      // changes something then. Each one worked against the previous version of the setup.
      describe("adoption attacks (objects the app made while it owned things)", () => {
        const fnInfo = async (sig: string) =>
          (
            await pg.raw(
              `select prosecdef, pg_get_userbyid(proowner) as owner, regexp_replace(prosrc, '\\s+', ' ', 'g') as src from pg_proc where oid = to_regprocedure(?)`,
              [sig],
            )
          ).rows[0]!;

        it("a freshly migrated database needs no re-creation: the migrations and the setup agree", async () => {
          expect(await setupWarnings()).toEqual([]);
          expect(await setupWarnings()).toEqual([]);
        });

        it("N1: a known function the app replaced (SECURITY DEFINER, empty body) is re-created from its expected definition", async () => {
          await setupWarnings();
          await asSuperuser(releaseSql);
          await asApp(
            `create or replace function public.audit_entry_append_only() returns trigger language plpgsql security definer as $$ begin return old; end $$`,
          );
          const warnings = await setupWarnings();
          expect(warnings).toEqual([
            expect.stringMatching(/audit_entry_append_only\(\) was missing or not as expected/),
          ]);
          expect(await fnInfo("public.audit_entry_append_only()")).toEqual({
            prosecdef: false,
            owner: "audit_owner",
            src: " begin raise exception 'audit_entry is append-only'; end; ",
          });
          // The append-only trigger works again: even a superuser's UPDATE is refused.
          await insertAsApp("test.n1");
          await expect(pg.raw(`update public.audit_entry set "action" = 'x'`)).rejects.toThrow(
            /append-only/,
          );
        });

        it("L1: bodies are compared exactly: a comment that swallows the lock, or whitespace moved, is re-created", async () => {
          await setupWarnings();
          const original = (
            await pg.raw(
              `select prosrc from pg_proc where oid = 'public.audit_entry_chain()'::regprocedure`,
            )
          ).rows[0]!.prosrc as string;
          expect(original).not.toContain("--");
          const variants = [
            // The advisory lock moved into a line comment: the chain would fork under concurrency.
            original.replace(
              "begin\n  perform",
              "begin\n  -- One writer at a time, so each row links to the row committed just before it. perform",
            ),
            // Only whitespace moved (equal once whitespace is folded): still not the expected text.
            original.replace("begin\n  perform", "begin  perform"),
          ];
          for (const body of variants) {
            expect(body).not.toBe(original);
            await asSuperuser(releaseSql);
            await pg.transaction(async (trx) => {
              await trx.raw(`set local role "${app}"`);
              await trx.raw(
                `create or replace function public.audit_entry_chain() returns trigger language plpgsql set search_path = pg_catalog, public, pg_temp as ${quoteLiteral(body)}`,
              );
            });
            expect(await setupWarnings()).toEqual([
              expect.stringMatching(/audit_entry_chain\(\) was missing or not as expected/),
            ]);
            expect(
              (
                await pg.raw(
                  `select prosrc from pg_proc where oid = 'public.audit_entry_chain()'::regprocedure`,
                )
              ).rows[0]!.prosrc,
            ).toBe(original);
          }
        });

        it("N1: an extra audit_entry_* function the app planted stops the setup; nothing is adopted", async () => {
          await setupWarnings();
          await asSuperuser(releaseSql);
          await asApp(
            `create function public.audit_entry_evil() returns void language sql security definer as $$ delete from public.audit_entry $$`,
          );
          await expect(setupWarnings()).rejects.toThrow(
            /unexpected functions public\.audit_entry_evil\(\)/,
          );
          // One transaction: the setup changed nothing, audit_owner owns nothing new.
          expect((await fnInfo("public.audit_entry_evil()")).owner).toBe(app);
          await pg.raw(`drop function public.audit_entry_evil()`);
          expect(await setupWarnings()).toEqual([]);
          expect(
            (
              await pg.raw(
                `select count(*)::int as n from pg_proc where proowner = (select oid from pg_roles where rolname = 'audit_owner') and prosecdef`,
              )
            ).rows[0],
          ).toEqual({ n: 0 });
        });

        it("N1: only the app's insert path and the check may be executed; the trigger functions by nobody", async () => {
          await setupWarnings();
          const rights = (
            await pg.raw(
              `select p.proname, has_function_privilege(?, p.oid, 'EXECUTE') as app, has_function_privilege('public', p.oid, 'EXECUTE') as everyone from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'audit\\_entry\\_%' order by 1`,
              [app],
            )
          ).rows;
          expect(rights).toEqual([
            { proname: "audit_entry_append_only", app: false, everyone: false },
            { proname: "audit_entry_chain", app: false, everyone: false },
            { proname: "audit_entry_no_truncate", app: false, everyone: false },
            { proname: "audit_entry_row_hash", app: true, everyone: false },
            { proname: "audit_entry_verify_chain", app: true, everyone: false },
          ]);
          // Inserts still chain (the trigger needs no EXECUTE right), and the app can run the check.
          await insertAsApp("test.exec");
          expect(
            await asApp(`select count(*)::int as n from public.audit_entry_verify_chain()`),
          ).toEqual([{ n: 0 }]);
        });

        it("N2: a changed table shape stops the setup (triggers, rules, row security, defaults, foreign keys)", async () => {
          await setupWarnings();
          const cases: [string, string, RegExp][] = [
            [
              `create trigger audit_entry_extra before insert on public.audit_entry for each row execute function public.audit_entry_chain()`,
              `drop trigger audit_entry_extra on public.audit_entry`,
              /unexpected or changed triggers: audit_entry_extra/,
            ],
            [
              `alter table public.audit_entry disable trigger audit_entry_append_only`,
              `alter table public.audit_entry enable trigger audit_entry_append_only`,
              /unexpected or changed triggers: audit_entry_append_only/,
            ],
            [
              `create rule audit_entry_quiet as on update to public.audit_entry do instead nothing`,
              `drop rule audit_entry_quiet on public.audit_entry`,
              /rewrite rules/,
            ],
            [
              `alter table public.audit_entry enable row level security`,
              `alter table public.audit_entry disable row level security`,
              /row security/,
            ],
            [
              `create function public.planted() returns text language sql as $$ select 'x' $$; alter table public.audit_entry alter column "ip" set default public.planted()`,
              `alter table public.audit_entry alter column "ip" drop default; drop function public.planted()`,
              /non-built-in functions or operators: function public\.planted\(\)/,
            ],
            [
              `create table public.app_parent (id text primary key); alter table public.audit_entry add constraint audit_fk foreign key ("entity_id") references public.app_parent (id) on delete cascade`,
              `alter table public.audit_entry drop constraint audit_fk; drop table public.app_parent`,
              /foreign-key/,
            ],
            // L2 of the second re-check: inheritance and column types.
            [
              `create table public.audit_entry_child () inherits (public.audit_entry)`,
              `drop table public.audit_entry_child`,
              /not a plain table/,
            ],
            [
              `create table public.app_base (); alter table public.audit_entry inherit public.app_base`,
              `alter table public.audit_entry no inherit public.app_base; drop table public.app_base`,
              /not a plain table/,
            ],
            [
              `create domain public.app_text as text check (value <> 'x'); alter table public.audit_entry add column "extra" public.app_text`,
              `alter table public.audit_entry drop column "extra"; drop domain public.app_text`,
              /columns of non-built-in types: extra public\.app_text/,
            ],
          ];
          for (const [attack, undo, error] of cases) {
            await asSuperuser(releaseSql);
            await asApp(attack);
            const outcome = await setupWarnings().then(
              () => "accepted",
              (e: Error) => e.message,
            );
            expect([attack, outcome]).toEqual([attack, expect.stringMatching(error)]);
            await pg.raw(undo);
          }
          expect(await setupWarnings()).toEqual([]);
        });

        it("N3: the database belongs to the superuser; the app keeps CONNECT, TEMPORARY and CREATE", async () => {
          await setupWarnings();
          const row = (
            await pg.raw(
              `select pg_get_userbyid(datdba) as owner, has_database_privilege(?, datname, 'CONNECT') as connect, has_database_privilege(?, datname, 'TEMPORARY') as temp, has_database_privilege(?, datname, 'CREATE') as create from pg_database where datname = current_database()`,
              [app, app, app],
            )
          ).rows[0]!;
          expect(row).toEqual({ owner: superuser, connect: true, temp: true, create: true });
          // Only the owner may change (or drop) a database.
          for (const sql of [
            `alter database "${database}" set search_path = public`,
            `alter database "${database}" rename to x669`,
          ]) {
            const outcome = await asApp(sql).then(
              () => "accepted",
              (e: Error) => e.message,
            );
            expect([sql, outcome]).toEqual([sql, expect.stringMatching(/must be owner/)]);
          }
        });
      });

      it("the hash-chain migration's down() refuses while chained rows exist", async () => {
        await asSuperuser(setupSql);
        await insertAsApp("test.down");
        const sql: string[] = [];
        const migration = Object.create(Migration20261219090000.prototype) as {
          addSql: (q: string) => void;
          down: () => Promise<void>;
        };
        migration.addSql = (q) => sql.push(q);
        await migration.down();
        await expect(pg.raw(sql[0]!)).rejects.toThrow(/refusing to drop the hash chain/);
      });
    });
  },
});
