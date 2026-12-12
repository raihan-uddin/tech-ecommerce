import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261211233609 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table if exists "product_review" drop constraint if exists "product_review_product_id_customer_id_unique";`,
    );
    this.addSql(
      `create table if not exists "product_question" ("id" text not null, "product_id" text not null, "customer_id" text not null, "author_name" text null, "question" text not null, "status" text check ("status" in ('pending', 'published', 'rejected')) not null default 'pending', "answer" text null, "answered_at" timestamptz null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "product_question_pkey" primary key ("id"));`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_product_question_deleted_at" ON "product_question" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_product_question_product_id_status" ON "product_question" ("product_id", "status") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_product_question_status" ON "product_question" ("status") WHERE deleted_at IS NULL;`,
    );

    this.addSql(
      `create table if not exists "product_review" ("id" text not null, "product_id" text not null, "customer_id" text not null, "author_name" text null, "rating" integer not null, "title" text null, "text" text not null, "status" text check ("status" in ('pending', 'approved', 'rejected')) not null default 'pending', "reply" text null, "replied_at" timestamptz null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "product_review_pkey" primary key ("id"), constraint product_review_rating_check check (rating between 1 and 5));`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_product_review_deleted_at" ON "product_review" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_product_review_product_id_customer_id_unique" ON "product_review" ("product_id", "customer_id") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_product_review_product_id_status" ON "product_review" ("product_id", "status") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_product_review_status" ON "product_review" ("status") WHERE deleted_at IS NULL;`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "product_question" cascade;`);

    this.addSql(`drop table if exists "product_review" cascade;`);
  }
}
