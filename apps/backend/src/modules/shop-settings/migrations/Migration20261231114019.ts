import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Issue 2271, step 1 of 6: the empty counter table (docs/architecture/order-numbers.md §5.2). Nothing
// reads or writes it yet. `spare` is integer[] here and text[] in the snapshot: Medusa's model has no
// integer array, so a generated migration must not "correct" it. `down` drops the table; once the
// numbers are switched on, only after they were switched off again.
export class Migration20261231114019 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "order_number_counter" ("id" text not null, "first_number" integer not null, "last_number" integer not null, "spare" integer[] not null default '{}', "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "order_number_counter_pkey" primary key ("id"), constraint "order_number_counter_id_check" check (id = 'order'), constraint "order_number_counter_first_number_check" check (first_number > 0), constraint "order_number_counter_last_number_check" check (last_number >= first_number - 1), constraint "order_number_counter_spare_check" check (first_number <= all(spare) and last_number >= all(spare) and array_position(spare, null) is null));`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_order_number_counter_deleted_at" ON "order_number_counter" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "order_number_counter" cascade;`);
  }
}
