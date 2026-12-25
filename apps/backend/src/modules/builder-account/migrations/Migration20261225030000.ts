import { Migration } from "@medusajs/framework/mikro-orm/migrations";

// Packages of the Security builder can be saved, shared and quoted (issue 609).
// - `saved_package.builder` and `shared_package.builder` also take 'security' (default 'cctv').
// - `quotation.builder`: which rules price its `request`; null for a staff quotation. Filled in
//   from the shape of the answers (only security answers have a `purpose`), so a second up after
//   a down marks security rows right. The release before this one saves quotations without it, also
//   while a deploy runs, so a request without a builder is allowed; the other way round is not.
// - `quotation.requested`: 1 to 10 products asked for and not charged, or null.
//
// Down: the older release would run a security package through the CCTV rules and fail, so those
// rows are soft-deleted (nothing is destroyed), the older checks come back NOT VALID (they hold for
// new rows only) and the two columns go. What was in `requested` is lost for good. A later up does
// NOT bring the soft-deleted rows back by itself: docs/runbooks/security-builder.md has the SQL.
export class Migration20261225030000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`set local lock_timeout = '5s';`);
    for (const table of ["saved_package", "shared_package"]) {
      this.addSql(
        `alter table if exists "${table}" drop constraint if exists "${table}_builder_check";`,
      );
      this.addSql(
        `alter table if exists "${table}" add constraint "${table}_builder_check" check("builder" in ('cctv', 'security'));`,
      );
    }
    this.addSql(
      `alter table if exists "quotation" add column if not exists "builder" text check ("builder" in ('cctv', 'security')) null, add column if not exists "requested" jsonb null;`,
    );
    this.addSql(
      `update "quotation"
          set "builder" = case when "request"->'answers'->'purpose' is not null
                               then 'security' else 'cctv' end
        where "request" is not null and "builder" is null;`,
    );
    this.addSql(
      `alter table if exists "quotation" add constraint quotation_builder_request_check check(builder is null or request is not null);`,
    );
    this.addSql(
      `alter table if exists "quotation" add constraint quotation_requested_check check(requested is null or case when jsonb_typeof(requested) = 'array' then jsonb_array_length(requested) between 1 and 10 else false end);`,
    );
  }

  override async down(): Promise<void> {
    this.addSql(`set local lock_timeout = '5s';`);
    for (const table of ["saved_package", "shared_package", "quotation"]) {
      this.addSql(
        `update "${table}" set "deleted_at" = now() where "builder" = 'security' and "deleted_at" is null;`,
      );
    }
    for (const table of ["saved_package", "shared_package"]) {
      this.addSql(
        `alter table if exists "${table}" drop constraint if exists "${table}_builder_check";`,
      );
      this.addSql(
        `alter table if exists "${table}" add constraint "${table}_builder_check" check("builder" in ('cctv')) not valid;`,
      );
    }
    this.addSql(
      `alter table if exists "quotation" drop constraint if exists quotation_builder_request_check;`,
    );
    this.addSql(
      `alter table if exists "quotation" drop constraint if exists quotation_requested_check;`,
    );
    this.addSql(
      `alter table if exists "quotation" drop column if exists "builder", drop column if exists "requested";`,
    );
  }
}
