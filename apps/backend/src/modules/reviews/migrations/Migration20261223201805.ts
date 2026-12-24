import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Issue 326: the `hidden` status for reviews and questions, and the list of customers who may
// not write them (`review_block`). Additive.
export class Migration20261223201805 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "review_block" drop constraint if exists "review_block_customer_id_unique";`,
    );
    this.addSql(
      `create table if not exists "review_block" ("id" text not null, "customer_id" text not null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "review_block_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_review_block_deleted_at" ON "review_block" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_review_block_customer_id_unique" ON "review_block" ("customer_id") WHERE deleted_at IS NULL;`,
    );

    this.addSql(
      `alter table if exists "product_question" drop constraint if exists "product_question_status_check";`,
    );

    this.addSql(
      `alter table if exists "product_review" drop constraint if exists "product_review_status_check";`,
    );

    this.addSql(
      `alter table if exists "product_question" add constraint "product_question_status_check" check("status" in ('pending', 'published', 'rejected', 'hidden'));`,
    );

    this.addSql(
      `alter table if exists "product_review" add constraint "product_review_status_check" check("status" in ('pending', 'approved', 'rejected', 'hidden'));`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "review_block" cascade;`);

    this.addSql(
      `alter table if exists "product_question" drop constraint if exists "product_question_status_check";`,
    );

    this.addSql(
      `alter table if exists "product_review" drop constraint if exists "product_review_status_check";`,
    );

    // The older schema has no `hidden`: a hidden item stays off the page as `rejected`.
    this.addSql(`update "product_question" set "status" = 'rejected' where "status" = 'hidden';`);
    this.addSql(`update "product_review" set "status" = 'rejected' where "status" = 'hidden';`);

    this.addSql(
      `alter table if exists "product_question" add constraint "product_question_status_check" check("status" in ('pending', 'published', 'rejected'));`,
    );

    this.addSql(
      `alter table if exists "product_review" add constraint "product_review_status_check" check("status" in ('pending', 'approved', 'rejected'));`,
    );
  }
}
