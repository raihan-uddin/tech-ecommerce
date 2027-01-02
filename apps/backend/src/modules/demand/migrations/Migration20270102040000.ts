import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// A private file can be listed when it is made, to be deleted later (issue 2524: order exports).
// Additive: one empty column. After `down` the job deletes listed exports at its next run.
export class Migration20270102040000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "private_file_deletion" add column if not exists "delete_after" timestamptz null;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(
      `alter table if exists "private_file_deletion" drop column if exists "delete_after";`,
    );
  }
}
