import { type MigrateDownArgs, type MigrateUpArgs, sql } from "@payloadcms/db-postgres";

// Issue 580: a CMS account can be switched off without deleting it. Existing accounts stay on.
//
// Two triggers, because Payload writes a whole account back from an earlier read (sign-in, session
// refresh, sign-out, a save of one's own name), which would undo a switch made in between:
// - users_keep_access: `role` and `disabled` keep their stored value unless this transaction was
//   told that they really change (collections/users.ts sets cms.role / cms.switch).
// - users_keep_owner: the last owner who can sign in is not demoted, switched off or deleted. The
//   lock (the same key as in collections/users.ts) makes parallel changes wait for each other.

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "users" ADD COLUMN "disabled" boolean DEFAULT false;

  CREATE FUNCTION "users_keep_access"() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF current_setting('cms.switch', true) IS DISTINCT FROM 'on' THEN
      NEW."disabled" := OLD."disabled";
    END IF;
    IF current_setting('cms.role', true) IS DISTINCT FROM 'on' THEN
      NEW."role" := OLD."role";
    END IF;
    RETURN NEW;
  END $$;
  CREATE TRIGGER "users_keep_access" BEFORE UPDATE ON "users"
    FOR EACH ROW EXECUTE FUNCTION "users_keep_access"();

  CREATE FUNCTION "users_keep_owner"() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF OLD."role" <> 'owner' OR OLD."disabled" IS TRUE THEN
      RETURN NULL;
    END IF;
    IF TG_OP = 'UPDATE' AND NEW."role" = 'owner' AND NEW."disabled" IS NOT TRUE THEN
      RETURN NULL;
    END IF;
    PERFORM pg_advisory_xact_lock(580001);
    IF NOT EXISTS (
      SELECT 1 FROM "users" WHERE "role" = 'owner' AND "disabled" IS NOT TRUE
    ) THEN
      RAISE EXCEPTION 'Keep at least one owner: make someone else owner first.';
    END IF;
    RETURN NULL;
  END $$;
  CREATE TRIGGER "users_keep_owner" AFTER UPDATE OF "role", "disabled" OR DELETE ON "users"
    FOR EACH ROW EXECUTE FUNCTION "users_keep_owner"();`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TRIGGER IF EXISTS "users_keep_owner" ON "users";
  DROP FUNCTION IF EXISTS "users_keep_owner"();
  DROP TRIGGER IF EXISTS "users_keep_access" ON "users";
  DROP FUNCTION IF EXISTS "users_keep_access"();
  ALTER TABLE "users" DROP COLUMN IF EXISTS "disabled";`);
}
