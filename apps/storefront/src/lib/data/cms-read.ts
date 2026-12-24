import "server-only";
import { unstable_cache } from "next/cache";
import type { Payload } from "payload";
import { cmsEnabled, shopReadsCms } from "../../payload/enabled.ts";

// How the shop reads the CMS (issues 519, 586): guides, info pages and menus, each through one
// cached read under its `cms:` tag. "Off" and "cannot be read" are different answers: only "off"
// may fall back to the files in the release, else a database outage would bring back a page that
// staff unpublished.

/** The CMS is on, but could not be read, and this process has not read it before. */
export class CmsUnreadable extends Error {}

/** On globalThis: the pages' bundles are separate, the process is one. */
const lastGood = ((globalThis as { __tnCmsLastGood?: Map<string, unknown> }).__tnCmsLastGood ??=
  new Map());

/** Tests only. */
export const forgetCmsReads = () => lastGood.clear();

/**
 * The reader of one kind of content: null while the CMS is off, the last good answer while it
 * cannot be read, and `CmsUnreadable` when there is none.
 */
export function cmsReader<T extends object>(
  tag: string,
  read: (payload: Payload) => Promise<T | null>,
): () => Promise<T | null> {
  const options = { tags: [tag], revalidate: 600 };
  const cached = unstable_cache(
    async () => {
      const { getPayload } = await import("payload");
      const { default: config } = await import("@payload-config");
      return read(await getPayload({ config }));
    },
    [tag],
    options,
  );
  // A release is built without the CMS. Its pages carry the tag all the same, so the first signal
  // after a deploy (infra/scripts/deploy.sh) drops the ones made from the release's files.
  const builtWithout = unstable_cache(async () => null, [tag, "off"], options);
  return async () => {
    if (!cmsEnabled() && !shopReadsCms())
      return process.env.NEXT_PHASE === "phase-production-build" ? builtWithout() : null;
    try {
      const answer = await cached();
      lastGood.set(tag, answer);
      return answer;
    } catch (err) {
      console.error(`CMS read failed (${tag})`, err);
      if (lastGood.has(tag)) return lastGood.get(tag) as T | null;
      throw new CmsUnreadable(tag);
    }
  };
}
