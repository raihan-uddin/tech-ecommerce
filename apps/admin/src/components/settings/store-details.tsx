"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { SETTINGS } from "../../lib/messages.ts";
import {
  formOf,
  storeErrors,
  STORE_CARDS,
  withForm,
  type Business,
  type Form,
  type StoreCard,
} from "../../lib/settings.ts";
import { isDirty } from "../../lib/ui.ts";
import { useLeaveWarning } from "../product/use-leave-warning.ts";
import { QueryView } from "../screen-state.tsx";
import { Card, TextField } from "../ui/index.ts";
import { SaveProblem } from "./save-problem.tsx";

type Answer = { key: string; value: Business | null };
const KEY = ["settings", "business"] as const;
const PATH = "/admin/settings/business";
const T = SETTINGS.store;

/**
 * Store details (issue 472, A18 146:1482 in B · Modern): the business setting in three cards, each
 * with its own Save. A card sends the setting as the server has it now with only its own boxes
 * changed, so a colleague's change to another part is kept. Saving needs `settings.edit`.
 */
export function StoreDetails({ canEdit }: { canEdit: boolean }) {
  const query = useQuery({
    queryKey: KEY,
    queryFn: () => adminFetch<Answer>(PATH),
    refetchOnWindowFocus: false,
  });
  return (
    <QueryView query={query}>
      {(data) => (
        <>
          {canEdit ? null : <p className="text-body-sm text-fg-secondary">{T.readOnly}</p>}
          {(Object.keys(STORE_CARDS) as StoreCard[]).map((card) => (
            <StoreCardForm key={card} card={card} value={data.value ?? {}} canEdit={canEdit} />
          ))}
        </>
      )}
    </QueryView>
  );
}

function StoreCardForm({
  card,
  value,
  canEdit,
}: {
  card: StoreCard;
  value: Business;
  canEdit: boolean;
}) {
  const qc = useQueryClient();
  const fields = STORE_CARDS[card];
  const loaded = formOf(value, fields);
  const [draft, setDraft] = useState<Form | null>(null);
  const [tried, setTried] = useState(false);
  const form = draft ?? loaded;
  const dirty = draft !== null && isDirty(loaded, draft);
  const errors = storeErrors(value, fields, form);
  const boxes = useRef<Record<string, HTMLInputElement | null>>({});
  useLeaveWarning(canEdit && dirty);

  const save = useMutation({
    mutationFn: async (sent: Form) => {
      // As the server has it now: a colleague's change to another part stays.
      const now = await adminFetch<Answer>(PATH);
      return adminFetch<Answer>(PATH, {
        method: "POST",
        body: { value: withForm(now.value ?? {}, fields, sent) },
      });
    },
    onSuccess: (answer) => {
      qc.setQueryData(KEY, answer);
      setDraft(null);
      setTried(false);
    },
  });

  function change(path: string, text: string) {
    setDraft({ ...form, [path]: text });
    if (save.isSuccess || save.isError) save.reset();
  }

  function onSave() {
    setTried(true);
    const first = fields.find((f) => errors[f.path]);
    if (first) {
      boxes.current[first.path]?.focus();
      return;
    }
    save.mutate(form);
  }

  return (
    <Card
      id={`store-${card}`}
      title={T[card].title}
      save={
        canEdit
          ? {
              dirty: dirty || save.isPending || save.isError,
              pending: save.isPending,
              saved: save.isSuccess,
              onSave,
            }
          : undefined
      }
    >
      <p className="text-body-sm text-fg-secondary">{T[card].help}</p>
      <div className="grid gap-3.5 md:grid-cols-2">
        {fields.map((f) => (
          <TextField
            key={f.path}
            ref={(el) => {
              boxes.current[f.path] = el;
            }}
            name={f.path}
            label={f.label}
            type={"type" in f ? f.type : "text"}
            value={form[f.path] ?? ""}
            disabled={!canEdit || save.isPending}
            // A box shows its problem once changed, or after a Save.
            error={tried || loaded[f.path] !== form[f.path] ? errors[f.path] : null}
            onValueChange={(text) => change(f.path, text)}
          />
        ))}
      </div>
      {tried && Object.keys(errors).length ? (
        <p className="text-body-sm text-status-danger-text">{T.fixFirst}</p>
      ) : null}
      <SaveProblem
        error={save.error}
        // What was typed goes once their version is here, so the next change starts from it.
        reload={async () => {
          await qc.refetchQueries({ queryKey: KEY });
          setDraft(null);
          save.reset();
        }}
      />
    </Card>
  );
}
