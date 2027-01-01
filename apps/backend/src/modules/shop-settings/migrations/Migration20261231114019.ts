import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Issue 2271, step 1 of 6: the empty counter table (docs/architecture/order-numbers.md §5.2). Nothing
// reads or writes it yet.
//
// On purpose without a model, unlike our other tables, so it is not in the snapshot either. A model
// brings `deleted_at` (a soft-deleted counter is gone for Medusa's readers, while it still counts in
// SQL and blocks a new row) and service methods that write without the locks. Only plain SQL uses it.
export class Migration20261231114019 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "order_number_counter" ("id" text not null, "first_number" integer not null, "last_number" integer not null, "spare" integer[] not null default '{}', "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), constraint "order_number_counter_pkey" primary key ("id"), constraint "order_number_counter_id_check" check (id = 'order'), constraint "order_number_counter_first_number_check" check (first_number > 0), constraint "order_number_counter_last_number_check" check (last_number >= first_number - 1), constraint "order_number_counter_spare_check" check (first_number <= all(spare) and last_number >= all(spare) and array_position(spare, null) is null));`,
    );
  }

  override async down(): Promise<void> {
    // A row means that the numbers are switched on: switch them off first (§6.2).
    // Two ifs: in one condition, Postgres looks up the table even when it is not there. The lock
    // is held to the drop, so no row can be committed between the check and the drop.
    this.addSql(
      `do $$ begin if to_regclass('order_number_counter') is not null then lock table "order_number_counter" in access exclusive mode; if exists (select 1 from "order_number_counter") then raise exception 'order_number_counter has a row: refusing to drop it, switch the order numbers off first'; end if; end if; end $$;`,
    );
    this.addSql(`drop table if exists "order_number_counter";`);
  }
}
