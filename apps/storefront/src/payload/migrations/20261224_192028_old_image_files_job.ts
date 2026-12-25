import { type MigrateDownArgs, type MigrateUpArgs, sql } from "@payloadcms/db-postgres";

// Issue 2030: the job that deletes the old files of a replaced or cropped image. Only the job's
// name is new, in Payload's two lists of job names.

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TYPE "public"."enum_payload_jobs_log_task_slug" ADD VALUE IF NOT EXISTS 'deleteOldImageFiles' BEFORE 'schedulePublish';
  ALTER TYPE "public"."enum_payload_jobs_task_slug" ADD VALUE IF NOT EXISTS 'deleteOldImageFiles' BEFORE 'schedulePublish';`);
}

// The name stays: Postgres cannot take one out, jobs that wait may use it, and an earlier release
// works with it there (it never runs the "images" queue).
export async function down(_args: MigrateDownArgs): Promise<void> {}
