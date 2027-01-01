import { toast } from "@medusajs/ui";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { DEFAULT_LANG, readLang } from "./i18n";
import { errorText, isBelowMargin, isMarginRefusal } from "./sdk";

const watched = new WeakSet<QueryClient>();

/** The refusal in the chosen language, for longer. One id: a second try replaces the notice. */
export function noticeOf(client: QueryClient, error: unknown, id: string) {
  const me = client.getQueryData<{ user: { id: string } }>(["users-me"]);
  const lang = me ? readLang(me.user.id) : DEFAULT_LANG;
  toast.warning(errorText(error)[lang], { id, duration: 30_000 });
}

/**
 * Says why a promotion (issue 352) or a price (issue 2435) was not saved: Medusa's own forms show it
 * only for a few seconds, and in English. Opening the page of a product, variant, price list or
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
      if (!isMarginRefusal(event.action.error)) return;
      noticeOf(client, event.action.error, "margin-refusal");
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
