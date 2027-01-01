import { toast } from "@medusajs/ui";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { DEFAULT_LANG, readLang } from "./i18n";
import { errorText, isBelowMargin, isMarginRefusal, isRoleRefusal, photosNotSaved } from "./sdk";

const watched = new WeakSet<QueryClient>();

/** Medusa's forms on top of an order or a staff order, such as "Edit items". */
const ORDER_FORM = /^\/app\/(draft-orders|orders)\/[^/]+\/./;

/**
 * Says why a promotion (issue 352), a price (issue 2435) or photos (issue 2482) were not saved:
 * Medusa's own forms show it only for a few seconds, and in English, or not at all. In বাংলা also
 * that the role may not do it, in the forms of an order (issue 2511). Opening the page of a product, variant, price list or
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
      const me = client.getQueryData<{ user: { id: string } }>(["users-me"]);
      const lang = me ? readLang(me.user.id) : DEFAULT_LANG;
      // Medusa's own pop-up says it in English.
      const role = lang === "bn" && isRoleRefusal(error) && ORDER_FORM.test(location.pathname);
      if (!photos && !role && !isMarginRefusal(error)) return;
      // One id: a second try replaces the notice.
      toast.warning((photos ?? errorText(error))[lang], {
        id: "margin-refusal",
        duration: 30_000,
      });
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
