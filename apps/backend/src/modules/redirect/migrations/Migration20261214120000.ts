import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Issue 517: a rule can also say "gone" (410). `to_path` is then empty, `type` tells the two apart;
// every existing row stays a 301.
export class Migration20261214120000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`alter table if exists "redirect" alter column "to_path" drop not null;`);
    this.addSql(
      `alter table if exists "redirect" add column if not exists "type" text check ("type" in ('301', '410')) not null default '301';`,
    );
  }

  override async down(): Promise<void> {
    // A 410 rule has no target: drop those rows before the column is required again.
    this.addSql(`delete from "redirect" where "type" = '410';`);
    this.addSql(`alter table if exists "redirect" drop column if exists "type";`);
    this.addSql(`alter table if exists "redirect" alter column "to_path" set not null;`);
  }
}
