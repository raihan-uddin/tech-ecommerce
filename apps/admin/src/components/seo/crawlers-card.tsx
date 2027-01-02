"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CRAWLERS, type CrawlerId } from "@technova/clients/robots";
import { useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { SEO_CENTER } from "../../lib/messages.ts";
import { blockedOf } from "../../lib/seo-center.ts";
import { isDirty } from "../../lib/ui.ts";
import { QueryView } from "../screen-state.tsx";
import { Card } from "../ui/index.ts";
import { saveErrorText } from "./parts.tsx";

const T = SEO_CENTER.crawlers;
const KEY = ["settings", "robots"];
const GROUPS = ["search", "training"] as const;

/**
 * Crawlers (issue 520 in the old admin): the `robots` setting lists the crawlers robots.txt
 * blocks. A box ticked = allowed. Save shows only while something changed; blocking a search
 * crawler says what it costs before the save.
 */
export function CrawlersCard({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient();
  const stored = useQuery({
    queryKey: KEY,
    queryFn: () => adminFetch<{ value: unknown }>("/admin/settings/robots"),
  });
  const [draft, setDraft] = useState<CrawlerId[] | null>(null);
  const [saved, setSaved] = useState(false);
  const loaded = blockedOf(stored.data?.value);
  const blocked = draft ?? loaded;
  const save = useMutation({
    mutationFn: (next: CrawlerId[]) =>
      adminFetch("/admin/settings/robots", { method: "POST", body: { value: { blocked: next } } }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: KEY });
      setDraft(null);
      setSaved(true);
    },
  });
  const toggle = (id: CrawlerId, allowed: boolean) => {
    const next = allowed ? blocked.filter((b) => b !== id) : [...blocked, id];
    // Registry order, so the same set compares equal however it was clicked.
    setDraft(CRAWLERS.map((c) => c.id).filter((c) => next.includes(c)));
    setSaved(false);
    save.reset();
  };
  const blockedSearch = CRAWLERS.filter((c) => c.group === "search" && blocked.includes(c.id));

  return (
    <Card
      title={T.title}
      save={
        canEdit
          ? {
              dirty: draft !== null && isDirty(loaded, draft),
              pending: save.isPending,
              saved,
              onSave: () => draft && save.mutate(draft),
            }
          : undefined
      }
    >
      <p className="text-body-sm text-fg-secondary">{T.help}</p>
      <QueryView query={stored}>
        {() => (
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            {GROUPS.map((group) => (
              <fieldset key={group} className="flex min-w-0 flex-col gap-2">
                <legend className="text-body font-bold text-fg-primary">
                  {T.groups[group].title}
                </legend>
                <p className="text-caption text-fg-muted">{T.groups[group].help}</p>
                {CRAWLERS.filter((c) => c.group === group).map((c) => {
                  const allowed = !blocked.includes(c.id);
                  return (
                    <label
                      key={c.id}
                      className="flex min-h-10 items-center justify-between gap-3 rounded-xl bg-surface-tile px-3 py-2"
                    >
                      <span className="text-body text-fg-primary">{c.userAgent}</span>
                      <span className="flex items-center gap-2 text-body-sm text-fg-secondary">
                        {allowed ? T.allowed : T.blocked}
                        <input
                          type="checkbox"
                          className="size-5 accent-brand-primary"
                          checked={allowed}
                          disabled={!canEdit}
                          onChange={(e) => toggle(c.id, e.target.checked)}
                        />
                      </span>
                    </label>
                  );
                })}
              </fieldset>
            ))}
          </div>
        )}
      </QueryView>
      {blockedSearch.map((c) => (
        <p key={c.id} className="text-body-sm text-status-warning-text">
          {T.searchWarning(c.userAgent)}
        </p>
      ))}
      <p className="text-caption text-fg-muted">{T.cloudflare}</p>
      {save.isError ? (
        <p role="alert" className="text-body-sm text-status-danger-text">
          {saveErrorText(save.error)}
        </p>
      ) : null}
    </Card>
  );
}
