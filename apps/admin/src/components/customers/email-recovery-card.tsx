"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { cx } from "@technova/ui";
import { useEffect, useId, useRef, useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import {
  emailRecoveryPath,
  looksLikeEmail,
  recoveryBody,
  recoveryError,
  type RecoveryForm,
  type RecoveryProof,
} from "../../lib/customers.ts";
import { EMAIL_RECOVERY as T } from "../../lib/messages.ts";
import { Card, TextField, pillClass } from "../ui/index.ts";

const EMPTY: RecoveryForm = { email: "", called: false, proof: "", locale: "en" };
const PROOFS: RecoveryProof[] = ["recent_order", "id_with_name"];

/**
 * A customer who forgot the password of an account without an email (issue 2000), as the old
 * admin's card: after two checks, the Owner has the shop send a link to the customer's address.
 * The email is added only when the customer opens it and enters the number they sign in with.
 * `POST /admin/customers/:id/email-recovery` checks the role, limits and writes the activity log
 * (without the address). The screen shows this card only to the Owner; `sent` keeps it after
 * sending, also once the email is there.
 */
export function EmailRecoveryCard({
  customerId,
  hasEmail,
  onSent,
}: {
  customerId: string;
  hasEmail: boolean;
  onSent: () => void;
}) {
  const [form, setForm] = useState<RecoveryForm>(EMPTY);
  const [sent, setSent] = useState(false);
  const body = recoveryBody(form);
  const send = useMutation({
    mutationFn: () => adminFetch(emailRecoveryPath(customerId), { method: "POST", body }),
    onSuccess: () => {
      setSent(true);
      setForm(EMPTY);
      onSent();
    },
  });
  // What to tell the customer takes the focus the button had.
  const told = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (sent) told.current?.focus();
  }, [sent, send.submittedAt]);
  // Read the customer again when staff come back to the tab: the email shows once it is added.
  const qc = useQueryClient();
  const waiting = sent && !hasEmail;
  useEffect(() => {
    if (!waiting) return;
    const read = () => {
      if (!document.hidden) void qc.invalidateQueries({ queryKey: ["customer", customerId] });
    };
    document.addEventListener("visibilitychange", read);
    return () => document.removeEventListener("visibilitychange", read);
  }, [qc, waiting, customerId]);

  const ids = useId();
  const set = (change: Partial<RecoveryForm>) => setForm((f) => ({ ...f, ...change }));
  const error = send.isError ? T.errors[recoveryError(send.error)] : null;
  const radio =
    "size-4 shrink-0 accent-brand-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

  return (
    <Card title={T.title}>
      <div
        ref={told}
        tabIndex={-1}
        role="status"
        className="rounded-xl outline-none focus-visible:outline-2 focus-visible:outline-focus-ring"
      >
        {sent ? (
          <p className="rounded-xl bg-status-success-soft p-3 text-body-sm text-status-success-text">
            {T.sent}
          </p>
        ) : null}
      </div>
      {hasEmail ? null : (
        <form
          className="flex flex-col gap-3.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (body && !send.isPending) send.mutate();
          }}
        >
          <p className="text-body-sm text-fg-secondary">{T.intro}</p>
          <label className="flex items-start gap-2 text-body-sm text-fg-primary">
            <input
              type="checkbox"
              checked={form.called}
              onChange={(e) => set({ called: e.target.checked })}
              className={cx(radio, "mt-0.5")}
            />
            <span>{T.called}</span>
          </label>
          <fieldset className="flex flex-col gap-2" aria-describedby={`${ids}-check`}>
            <legend className="mb-1 text-body-sm font-semibold text-fg-secondary">{T.proof}</legend>
            {PROOFS.map((p) => (
              <label key={p} className="flex items-start gap-2 text-body-sm text-fg-primary">
                <input
                  type="radio"
                  name={`${ids}-proof`}
                  value={p}
                  checked={form.proof === p}
                  onChange={() => set({ proof: p })}
                  className={cx(radio, "mt-0.5")}
                />
                <span>{T.proofs[p]}</span>
              </label>
            ))}
          </fieldset>
          <p id={`${ids}-check`} className="text-caption text-fg-muted">
            {T.checkHelp}
          </p>
          <TextField
            label={T.address}
            helper={T.addressHelp}
            type="email"
            autoComplete="off"
            maxLength={254}
            value={form.email}
            onValueChange={(email) => set({ email })}
            validate={(v) => (v.trim() && !looksLikeEmail(v) ? T.invalidAddress : null)}
          />
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-body-sm font-semibold text-fg-secondary">
              {T.language}
            </legend>
            <div className="flex gap-4">
              {(["en", "bn"] as const).map((l) => (
                <label key={l} className="flex items-center gap-2 text-body-sm text-fg-primary">
                  <input
                    type="radio"
                    name={`${ids}-locale`}
                    value={l}
                    checked={form.locale === l}
                    onChange={() => set({ locale: l })}
                    className={radio}
                  />
                  <span lang={l}>{T.languages[l]}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {error ? (
            <p role="alert" className="text-body-sm text-status-danger-text">
              {error}
            </p>
          ) : null}
          <div>
            <button
              type="submit"
              disabled={!body || send.isPending}
              className={pillClass("primary")}
            >
              {send.isPending ? T.sending : T.send}
            </button>
          </div>
        </form>
      )}
    </Card>
  );
}
