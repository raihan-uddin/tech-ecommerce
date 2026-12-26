import { schedulePublishHandler } from "@payloadcms/ui/utilities/schedulePublishHandler";
import type { PayloadRequest } from "payload";
import { newerVersionProblem, publishProblem } from "./scheduled-jobs.ts";

type Args = Parameters<typeof schedulePublishHandler>[0] & {
  req: PayloadRequest;
  /** `updatedAt` of the version on the editor's screen (admin/publish-button.tsx). */
  openedAt?: unknown;
};

/**
 * The server function behind "Schedule publish" (issue 580): Payload's own, after checking that
 * the editor has the newest version open (issue 1741: the job publishes the newest one) and that
 * the document can be published as it is. Payload checks required fields only when the job runs.
 */
export async function schedulePublish(args: Args) {
  const { openedAt, ...own } = args;
  const { deleteID, doc, localeToPublish, req, type } = own;
  const collection = doc?.relationTo;
  if (!deleteID && type !== "unpublish" && (collection === "posts" || collection === "pages")) {
    const stale = await newerVersionProblem(req, collection, Number(doc!.value), openedAt);
    if (stale) return { error: stale };
    const locale =
      localeToPublish === "en" || localeToPublish === "bn" ? localeToPublish : undefined;
    const error = await publishProblem(
      req.payload,
      collection,
      Number(doc!.value),
      req.user,
      locale,
    );
    if (error) return { error };
  }
  return schedulePublishHandler(own);
}
