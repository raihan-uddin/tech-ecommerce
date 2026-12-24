import { sql, type PostgresAdapter } from "@payloadcms/db-postgres";
import {
  APIError,
  type CollectionBeforeChangeHook,
  createLocalReq,
  Forbidden,
  type Payload,
  type PayloadRequest,
  type Where,
} from "payload";
import { bilingual, say } from "../lib/cms/admin-text.ts";
import { can } from "./access.ts";

// Scheduled publish (issue 580): the rules around Payload's queued `schedulePublish` jobs.

type Scheduled = "posts" | "pages";
interface Job {
  id: number;
  updatedAt: string;
  waitUntil?: string | null;
  hasError?: boolean | null;
  input?: {
    type?: string;
    doc?: { relationTo?: string; value?: unknown };
  } | null;
}

/** Schedule jobs that have not finished: waiting, running or failed. */
async function openJobs(
  payload: Payload,
  where: Where[],
  req?: Partial<PayloadRequest>,
): Promise<Job[]> {
  const { docs } = await payload.find({
    collection: "payload-jobs",
    depth: 0,
    pagination: false,
    sort: "waitUntil",
    where: {
      and: [
        { taskSlug: { equals: "schedulePublish" } },
        { completedAt: { exists: false } },
        ...where,
      ],
    },
    ...(req ? { req } : {}),
  });
  return docs as unknown as Job[];
}

const ofDocument = (collection: string, id: number | string): Where[] => [
  { "input.doc.relationTo": { equals: collection } },
  { "input.doc.value": { equals: String(id) } },
];

const isPublish = (job: Job) => job.input?.type !== "unpublish";

/**
 * Articles and pages `beforeChange`: the job publishes the newest version, so while a publish is
 * waiting only someone who may publish can save one. Otherwise a writer's later draft would go
 * live without anyone approving it. Runs for a save, an autosave, a bulk edit and a restore.
 */
export const keepScheduledText: CollectionBeforeChangeHook = async ({
  collection,
  data,
  originalDoc,
  req,
}) => {
  if (!req.user || !originalDoc?.id || can(req.user, "content.publish")) return data;
  const waiting = await openJobs(
    req.payload,
    [{ hasError: { not_equals: true } }, ...ofDocument(collection.slug, originalDoc.id)],
    { transactionID: req.transactionID },
  );
  if (waiting.some(isPublish)) {
    throw new APIError(
      say(
        req,
        bilingual(
          "Scheduled for publishing; ask an editor to unschedule it.",
          "প্রকাশের সময় ঠিক করা আছে; বদলাতে হলে সম্পাদককে সময়সূচি বাতিল করতে বলুন।",
        ),
      ),
      409,
    );
  }
  return data;
};

/**
 * Why a publish cannot be scheduled from this screen, or null: someone saved a newer version after
 * the editor opened the page, and that is the one that would go live, unread. `openedAt`: the
 * `updatedAt` the screen shows; without it there is nothing to compare.
 */
export async function newerVersionProblem(
  req: PayloadRequest,
  collection: Scheduled,
  id: number,
  openedAt: unknown,
): Promise<string | null> {
  const opened = typeof openedAt === "string" ? Date.parse(openedAt) : NaN;
  if (Number.isNaN(opened)) return null;
  const newest = await req.payload.findByID({
    collection,
    id,
    depth: 0,
    draft: true,
    overrideAccess: false,
    user: req.user,
  });
  if (Date.parse(newest.updatedAt) <= opened) return null;
  return say(
    req,
    bilingual(
      "A newer version was saved after you opened this page. Reload it, check the text and schedule again.",
      "আপনি পেজটি খোলার পর নতুন একটি সংস্করণ সেভ হয়েছে। পেজটি রিলোড করে লেখা দেখে আবার সময় ঠিক করুন।",
    ),
  );
}

/**
 * Why this document cannot be published as it is now (a missing required field), or null. It
 * publishes in a transaction that is always rolled back, so the check is the job's own.
 */
export async function publishProblem(
  payload: Payload,
  collection: Scheduled,
  id: number,
  user: PayloadRequest["user"],
  locale?: "en" | "bn",
): Promise<string | null> {
  const req = await createLocalReq({ user: user ?? undefined }, payload);
  const transaction = await payload.db.beginTransaction();
  // Without one the check would really publish.
  if (!transaction) throw new Error("CMS: no database transaction for the publish check");
  req.transactionID = transaction;
  try {
    await payload.update({
      collection,
      id,
      data: { _status: "published" },
      depth: 0,
      overrideAccess: false,
      user,
      ...(locale ? { publishSpecificLocale: locale } : {}),
      context: { disableRevalidate: true },
      req,
    });
    return null;
  } catch (err) {
    if (err instanceof APIError && !(err instanceof Forbidden) && err.isPublic) return err.message;
    throw err;
  } finally {
    await payload.db.rollbackTransaction(transaction);
  }
}

/** A publish takes well under a second: a job still running after this was cut off. */
export const STUCK_MS = 10 * 60_000;

/**
 * Give back the jobs of a CMS process that stopped in the middle of one, so the next check runs
 * them again. If the document was published after the job started, the job had done its work (or
 * an editor did): it is removed, so it does not publish a later draft. Every change is tied to
 * the claim that was read, so two processes doing this at once release a job only once.
 */
export async function releaseStuckJobs(payload: Payload): Promise<void> {
  const stuck = await openJobs(payload, [
    { processing: { equals: true } },
    { updatedAt: { less_than: new Date(Date.now() - STUCK_MS).toISOString() } },
  ]);
  const { drizzle } = payload.db as unknown as PostgresAdapter;
  for (const job of stuck) {
    const collection = job.input?.doc?.relationTo;
    if (collection !== "posts" && collection !== "pages") continue;
    const { totalDocs } = await payload.countVersions({
      collection,
      where: {
        and: [
          { parent: { equals: Number(job.input?.doc?.value) } },
          { "version._status": { equals: "published" } },
          { updatedAt: { greater_than_equal: job.updatedAt } },
        ],
      },
    });
    const claim = sql`id = ${job.id} AND processing AND updated_at = ${job.updatedAt}::timestamptz`;
    await drizzle.execute(
      totalDocs > 0
        ? sql`DELETE FROM payload_jobs WHERE ${claim}`
        : sql`UPDATE payload_jobs SET processing = false, updated_at = now() WHERE ${claim}`,
    );
    payload.logger.warn({
      msg:
        totalDocs > 0 ? "CMS schedule: finished job removed" : "CMS schedule: stuck job released",
      job: job.id,
    });
  }
}

/** Not run this long after its time: the CMS checks once a minute, so something is wrong. */
const OVERDUE_MS = 5 * 60_000;

export interface ScheduleNote {
  state: "failed" | "overdue" | "waiting";
  text: string;
}

/** What the edit screen says about a document's scheduled events, in the reader's language. */
export async function scheduleNotes(
  payload: Payload,
  collection: Scheduled,
  id: number | string,
  language: string,
  now = Date.now(),
): Promise<ScheduleNote[]> {
  const [jobs, live] = await Promise.all([
    openJobs(payload, ofDocument(collection, id)),
    payload.findVersions({
      collection,
      depth: 0,
      limit: 1,
      sort: "-updatedAt",
      where: { and: [{ parent: { equals: id } }, { "version._status": { equals: "published" } }] },
    }),
  ]);
  const publishedAt = Date.parse(live.docs[0]?.updatedAt ?? "") || 0;
  const reader = { i18n: { language } };
  const when = new Intl.DateTimeFormat(language === "bn-BD" ? "bn-BD-u-nu-latn" : "en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    hourCycle: "h23",
    timeZone: "Asia/Dhaka",
  });
  return jobs.flatMap((job): ScheduleNote[] => {
    const due = Date.parse(job.waitUntil ?? "") || 0;
    const time = when.format(due);
    const publish = isPublish(job);
    if (job.hasError) {
      // Published since: the failure is settled.
      if (publishedAt > due) return [];
      const text = bilingual(
        `Scheduled ${publish ? "publish" : "unpublish"} failed (${time}). Check the document and schedule it again.`,
        `নির্ধারিত সময়ে ${publish ? "প্রকাশ করা" : "সাইট থেকে সরানো"} যায়নি (${time})। লেখা দেখে আবার সময় ঠিক করুন।`,
      );
      return [{ state: "failed", text: say(reader, text) }];
    }
    if (due < now - OVERDUE_MS) {
      const text = bilingual(
        `Scheduled ${publish ? "publish" : "unpublish"} is overdue (${time}).`,
        publish
          ? `নির্ধারিত প্রকাশ এখনও হয়নি (${time})।`
          : `নির্ধারিত সময় পার হলেও সাইট থেকে সরানো হয়নি (${time})।`,
      );
      return [{ state: "overdue", text: say(reader, text) }];
    }
    const text = bilingual(
      `${publish ? "Publishes" : "Unpublishes"} on ${time}.`,
      `${publish ? "প্রকাশ হবে" : "সাইট থেকে সরানো হবে"}: ${time}।`,
    );
    return [{ state: "waiting", text: say(reader, text) }];
  });
}
