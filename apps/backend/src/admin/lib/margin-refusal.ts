import { toast } from "@medusajs/ui";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { DEFAULT_LANG, readLang } from "./i18n";
import { errorMessage, errorText, MARGIN_REFUSAL } from "./sdk";

const watched = new WeakSet<QueryClient>();

/**
 * Says why a promotion was not saved (issue 352): Medusa's edit form shows nothing when the server
 * refuses, and its create form only for a few seconds. Opening the promotions list or a promotion
 * starts it once; it then also covers the create form, where no widget of ours is mounted.
 */
export function useMarginRefusal() {
  const client = useQueryClient();
  useEffect(() => {
    if (watched.has(client)) return;
    watched.add(client);
    client.getMutationCache().subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "error") return;
      if (!MARGIN_REFUSAL.test(errorMessage(event.action.error))) return;
      const me = client.getQueryData<{ user: { id: string } }>(["users-me"]);
      const lang = me ? readLang(me.user.id) : DEFAULT_LANG;
      // One id: a second try replaces the notice.
      toast.warning(errorText(event.action.error)[lang], {
        id: "margin-refusal",
        duration: 30_000,
      });
    });
  }, [client]);
}
