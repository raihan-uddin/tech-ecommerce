import { Migration } from "@medusajs/framework/mikro-orm/migrations";

/**
 * Hash chain on the audit log (issue 669): every new row stores the SHA-256 of the row before it
 * and of itself, so a changed, removed or inserted row breaks the chain
 * (`audit_entry_verify_chain()`). Filled by a BEFORE INSERT trigger, so the app cannot forge it;
 * a transaction-level advisory lock keeps the chain in insert order. Rows written before this
 * migration have no chain (the nightly R2 export holds them).
 *
 * The chain fields are not in the Medusa model: only the database writes them.
 */
export class Migration20261219090000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "audit_entry" add column if not exists "chain_seq" bigint null, add column if not exists "prev_hash" text null, add column if not exists "hash" text null;`,
    );
    this.addSql(
      `create index if not exists "IDX_audit_entry_chain_seq" on "audit_entry" ("chain_seq") where "chain_seq" is not null;`,
    );
    // What a row's hash covers: the previous hash, then every column a staff member could care
    // about, in a fixed order. jsonb text is canonical; the time is written in UTC with
    // microseconds, so the result does not depend on session settings.
    this
      .addSql(`create or replace function "audit_entry_row_hash"(prev text, e "audit_entry") returns text language sql stable as $$
  select encode(sha256(convert_to(coalesce(prev, '') || '|' || jsonb_build_array(
    e.chain_seq, e.id, e.actor_user_id, e.actor_email, e.actor_role, e.breakglass, e.action,
    e.entity_type, e.entity_id, e.before, e.after, e.ip, e.user_agent, e.source,
    to_char(e.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
  )::text, 'UTF8')), 'hex')
$$;`);
    this
      .addSql(`create or replace function "audit_entry_chain"() returns trigger language plpgsql as $$
declare
  last_seq bigint;
  last_hash text;
begin
  -- One writer at a time, so each row links to the row committed just before it.
  perform pg_advisory_xact_lock(hashtext('technova.audit_entry_chain'));
  select "chain_seq", "hash" into last_seq, last_hash from "audit_entry"
    where "chain_seq" is not null order by "chain_seq" desc limit 1;
  new."chain_seq" := coalesce(last_seq, 0) + 1;
  new."prev_hash" := last_hash;
  new."hash" := "audit_entry_row_hash"(last_hash, new);
  return new;
end $$;`);
    this.addSql(`drop trigger if exists "audit_entry_chain" on "audit_entry";`);
    this.addSql(
      `create trigger "audit_entry_chain" before insert on "audit_entry" for each row execute function "audit_entry_chain"();`,
    );
    // Rows that break the chain (none = intact): a missing or extra row, a wrong link, or a row
    // whose content no longer matches its hash.
    this
      .addSql(`create or replace function "audit_entry_verify_chain"() returns table(seq bigint, entry_id text, problem text) language plpgsql stable as $$
declare
  r "audit_entry";
  prev text := null;
  expect bigint := 1;
begin
  for r in select * from "audit_entry" a where a."chain_seq" is not null order by a."chain_seq", a."id" loop
    if r."chain_seq" <> expect then
      seq := r."chain_seq"; entry_id := r."id";
      problem := case when r."chain_seq" < expect then 'duplicate position' else 'rows missing before this one' end;
      return next;
    end if;
    if r."prev_hash" is distinct from prev then
      seq := r."chain_seq"; entry_id := r."id"; problem := 'link to the previous row does not match'; return next;
    end if;
    if r."hash" is distinct from "audit_entry_row_hash"(r."prev_hash", r) then
      seq := r."chain_seq"; entry_id := r."id"; problem := 'row changed after it was written'; return next;
    end if;
    prev := r."hash";
    expect := r."chain_seq" + 1;
  end loop;
end $$;`);
  }

  override async down(): Promise<void> {
    // Never throw chain evidence away by a rollback: refuse while chained rows exist.
    this.addSql(
      `do $$ begin if to_regclass('audit_entry') is not null and exists (select 1 from "audit_entry" where "chain_seq" is not null) then raise exception 'audit_entry has chained entries: refusing to drop the hash chain'; end if; end $$;`,
    );
    this.addSql(`drop trigger if exists "audit_entry_chain" on "audit_entry";`);
    this.addSql(`drop function if exists "audit_entry_verify_chain"();`);
    this.addSql(`drop function if exists "audit_entry_chain"();`);
    this.addSql(`drop function if exists "audit_entry_row_hash"(text, "audit_entry");`);
    this.addSql(`drop index if exists "IDX_audit_entry_chain_seq";`);
    this.addSql(
      `alter table if exists "audit_entry" drop column if exists "chain_seq", drop column if exists "prev_hash", drop column if exists "hash";`,
    );
  }
}
