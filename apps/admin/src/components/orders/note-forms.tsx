"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, formatNumber, Select } from "@technova/ui";
import { useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { ORDERS } from "../../lib/messages.ts";
import {
  COD_CALLS,
  COD_NOTE_MAX,
  codCallBody,
  codCallPath,
  notesPath,
  STAFF_NOTE_MAX,
  staffNoteBody,
  writeFailure,
  type CodCall,
} from "../../lib/orders.ts";
import { Textarea } from "../ui/index.ts";

const D = ORDERS.drawer;
const OUTCOMES = COD_CALLS.filter((c): c is CodCall => c !== "none");

/**
 * The drawer's writes (issue 2405): one COD call result with a note, and one staff note. The API
 * appends each with the staff member and the time, under a lock per order, and audits it; this
 * only sends what was typed. Shown only to a role with `orders.edit`; the API checks it again.
 */
export function CodCallForm({ orderId }: { orderId: string }) {
  const [outcome, setOutcome] = useState<CodCall | "">("");
  const [note, setNote] = useState("");
  const body = codCallBody(outcome, note);
  const save = useSave(orderId, codCallPath(orderId), () => {
    setOutcome("");
    setNote("");
  });
  const dirty = outcome !== "" || note.trim() !== "";
  return (
    <section className="flex flex-col gap-2.5 rounded-xl border border-line-default p-3.5">
      <h3 className="text-body font-bold text-fg-primary">{D.codForm.title}</h3>
      <p className="text-body-sm text-fg-secondary">{D.codForm.help}</p>
      <Select
        label={D.codForm.result}
        placeholder={D.codForm.choose}
        value={outcome}
        options={OUTCOMES.map((o) => ({ value: o, label: ORDERS.codCall[o] }))}
        onChange={(e) => {
          setOutcome(e.target.value as CodCall | "");
          save.reset();
        }}
      />
      <Textarea
        label={D.codForm.note}
        helper={D.codForm.noteHelp}
        minRows={2}
        maxLength={COD_NOTE_MAX}
        validate={tooLong(COD_NOTE_MAX)}
        value={note}
        onValueChange={(v) => {
          setNote(v);
          save.reset();
        }}
      />
      <Footer
        save={save}
        // Save only while something was chosen or typed (owner, 1 Jan 2027).
        shown={dirty || save.isPending}
        disabled={!body}
        label={D.codForm.save}
        saved={D.codForm.saved}
        onSave={() => body && save.mutate(body)}
      />
    </section>
  );
}

export function StaffNoteForm({ orderId }: { orderId: string }) {
  const [text, setText] = useState("");
  const body = staffNoteBody(text);
  const save = useSave(orderId, notesPath(orderId), () => setText(""));
  return (
    <div className="flex flex-col gap-2.5">
      <Textarea
        label={D.noteForm.label}
        helper={D.noteForm.help}
        minRows={2}
        maxLength={STAFF_NOTE_MAX}
        validate={tooLong(STAFF_NOTE_MAX)}
        value={text}
        onValueChange={(v) => {
          setText(v);
          save.reset();
        }}
      />
      <Footer
        save={save}
        shown={text.trim() !== "" || save.isPending}
        disabled={!body}
        label={D.noteForm.save}
        saved={D.noteForm.saved}
        onSave={() => body && save.mutate(body)}
      />
    </div>
  );
}

const tooLong = (max: number) => (value: string) =>
  value.trim().length > max ? D.tooLong(formatNumber(max)) : null;

/**
 * Sends one body; once saved the order, its history, the queue (its COD call column) and a search
 * the drawer was opened from are read again.
 */
function useSave(orderId: string, path: `/admin/${string}`, cleared: () => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: object) => adminFetch(path, { method: "POST", body }),
    onSuccess: async () => {
      cleared();
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["order", orderId] }),
        qc.invalidateQueries({ queryKey: ["order-history", orderId] }),
        qc.invalidateQueries({ queryKey: ["order-queue"] }),
        qc.invalidateQueries({ queryKey: ["order-search"] }),
      ]);
    },
  });
}

function Footer({
  save,
  shown,
  disabled,
  label,
  saved,
  onSave,
}: {
  save: ReturnType<typeof useSave>;
  shown: boolean;
  disabled: boolean;
  label: string;
  saved: string;
  onSave: () => void;
}) {
  const failed = save.error
    ? D.writeFailed[writeFailure(save.error instanceof ApiError ? save.error.status : null)]
    : null;
  return (
    <>
      {failed ? (
        <p role="alert" className="text-body-sm text-status-danger-text">
          {failed}
        </p>
      ) : null}
      {save.isSuccess ? (
        <p role="status" className="text-body-sm text-status-success-text">
          {saved}
        </p>
      ) : null}
      {shown ? (
        <div className="flex justify-end">
          <Button disabled={disabled || save.isPending} onClick={onSave}>
            {save.isPending ? D.saving : label}
          </Button>
        </div>
      ) : null}
    </>
  );
}
