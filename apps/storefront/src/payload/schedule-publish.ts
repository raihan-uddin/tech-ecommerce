import { schedulePublishHandler } from "@payloadcms/ui/utilities/schedulePublishHandler";
import type { PayloadRequest } from "payload";
import { publishProblem } from "./scheduled-jobs.ts";

type Args = Parameters<typeof schedulePublishHandler>[0] & { req: PayloadRequest };

/**
 * The server function behind "Schedule publish" (issue 580): Payload's own, after checking that
 * the document can be published as it is. Payload checks required fields only when the job runs.
 */
export async function schedulePublish(args: Args) {
  const { deleteID, doc, localeToPublish, req, type } = args;
  const collection = doc?.relationTo;
  if (!deleteID && type !== "unpublish" && (collection === "posts" || collection === "pages")) {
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
  return schedulePublishHandler(args);
}
