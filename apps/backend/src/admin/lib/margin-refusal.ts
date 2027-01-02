import { toast } from "@medusajs/ui";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { DEFAULT_LANG, readLang, type Text } from "./i18n";
import { errorText, isBelowMargin, isMarginRefusal, photosNotSaved } from "./sdk";

const watched = new WeakSet<QueryClient>();

/**
 * The refusal in the chosen language, for longer. An id for each subject: a second try replaces
 * its notice, and never one about something else.
 */
export function noticeOf(client: QueryClient, text: Text, id: string) {
  const me = client.getQueryData<{ user: { id: string } }>(["users-me"]);
  const lang = me ? readLang(me.user.id) : DEFAULT_LANG;
  toast.warning(text[lang], { id, duration: 30_000 });
}

/**
 * Says why a promotion (issue 352), a price (issue 2435) or photos (issue 2482) were not saved:
 * Medusa's own forms show it only for a few seconds, and in English, or not at all. Opening the page of a product, variant, price list or
 * promotion, or the list of the last two, starts it once; it then also covers the forms, where no
 * widget of ours is mounted.
 */
export function useMarginRefusal() {
  const client = useQueryClient();
  useEffect(() => {
    if (watched.has(client)) return;
    watched.add(client);
    client.getMutationCache().subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "error") return;
      const { error } = event.action;
      const photos = photosNotSaved(error);
      // The patched photo screens use the id of photos too: this takes the place of their English text.
      if (photos) noticeOf(client, photos, "photos-refusal");
      else if (isMarginRefusal(error)) noticeOf(client, errorText(error), "margin-refusal");
    });
  }, [client]);
}

/**
 * True once a save on this page, also in a form of Medusa's, was refused as below the minimum
 * margin. `of`: what the page shows; another one starts again.
 */
export function useBelowMarginRefused(of: string): boolean {
  const client = useQueryClient();
  const [refused, setRefused] = useState<string | null>(null);
  useEffect(
    () =>
      client.getMutationCache().subscribe((event) => {
        if (event.type !== "updated" || event.action.type !== "error") return;
        if (isBelowMargin(event.action.error)) setRefused(of);
      }),
    [client, of],
  );
  return refused === of;
}
