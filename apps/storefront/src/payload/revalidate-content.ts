import type { CollectionAfterChangeHook, CollectionAfterDeleteHook } from "payload";
import { tags } from "../lib/data/tags.ts";
import { sign } from "../lib/revalidate.ts";

// Drop the guides cache after a save (issue 519). `revalidateTag` helps when the CMS
// and the shop are the same process. The shop container is not on the CMS Docker
// network, so production refresh is the 10-minute ISR unless STOREFRONT_INTERNAL_URL
// and REVALIDATE_SECRET are both set. A failed ping never fails the save.

const HOOK_TIMEOUT_MS = 1500;

async function dropCmsCache(): Promise<void> {
  try {
    const { revalidateTag } = await import("next/cache");
    revalidateTag(tags.cmsPosts, { expire: 0 });
  } catch {
    // Collection tests load this file outside a Next server.
  }
  const base = process.env.STOREFRONT_INTERNAL_URL;
  const secret = process.env.REVALIDATE_SECRET;
  if (!base || !secret || secret.length < 32) return;
  const body = JSON.stringify({ tags: [tags.cmsPosts], paths: ["/guides"] });
  const timestamp = String(Math.floor(Date.now() / 1000));
  try {
    await fetch(new URL("/api/revalidate", base), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-revalidate-timestamp": timestamp,
        "x-revalidate-signature": sign(secret, timestamp, body),
      },
      body,
      signal: AbortSignal.timeout(HOOK_TIMEOUT_MS),
    });
  } catch {
    // The shop may be unreachable. The page revalidate is the safety net.
  }
}

function schedule(context: unknown): void {
  if (
    context &&
    typeof context === "object" &&
    "disableRevalidate" in context &&
    context.disableRevalidate
  ) {
    return;
  }
  void dropCmsCache();
}

export const revalidateContent: CollectionAfterChangeHook = ({ context }) => {
  schedule(context);
};

export const revalidateContentDelete: CollectionAfterDeleteHook = ({ context }) => {
  schedule(context);
};
