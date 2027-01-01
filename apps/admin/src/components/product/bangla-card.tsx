"use client";

import { Input } from "@technova/ui";
import { charCount } from "@technova/clients/content-rules";
import { useMutation } from "@tanstack/react-query";
import { useId, useRef, useState, type Ref } from "react";
import {
  BANGLA_KEYS,
  BANGLA_MAX,
  banglaChanges,
  banglaErrors,
  banglaOf,
  canCopyEnglish,
  contentPath,
  copyEnglish,
  type Bangla,
  type BanglaErrors,
} from "../../lib/bangla.ts";
import { BANGLA as T, PRODUCT } from "../../lib/messages.ts";
import { Card } from "./card.tsx";
import { useProduct } from "./context.ts";
import { useLeaveWarning } from "./use-leave-warning.ts";

/**
 * Figma B06 "বাংলা version" (issue 2371): the name, description and short summary on the Bangla
 * page. Its Save shows only while something changed; only these three keys are sent.
 */
export function BanglaCard() {
  const { product, rights, send } = useProduct();
  const [saved, setSaved] = useState<Bangla>(() => banglaOf(product));
  const [form, setForm] = useState<Bangla>(saved);
  const [errors, setErrors] = useState<BanglaErrors>({});
  const fields = {
    title_bn: useRef<HTMLInputElement>(null),
    description_bn: useRef<HTMLTextAreaElement>(null),
    summary_bn: useRef<HTMLTextAreaElement>(null),
  };
  const changes = banglaChanges(saved, form);
  const dirty = Object.keys(changes).length > 0;
  useLeaveWarning(dirty);

  const mutation = useMutation({
    mutationFn: async (sent: Partial<Bangla>) => {
      await send(contentPath(product.id), sent);
      setSaved((s) => ({ ...s, ...sent }));
    },
  });

  function change(field: keyof Bangla, value: string) {
    setForm((f) => ({ ...f, [field]: value }));
    if (errors[field]) setErrors((e) => ({ ...e, [field]: undefined }));
    if (mutation.isSuccess) mutation.reset();
  }

  function onSave() {
    const found = banglaErrors(form);
    setErrors(found);
    const first = BANGLA_KEYS.find((k) => found[k]);
    if (first) {
      fields[first].current?.focus();
      return;
    }
    if (dirty) mutation.mutate(changes);
  }

  const canEdit = rights.text;
  const showCopy = canEdit && canCopyEnglish(form, product);
  const count = (k: keyof Bangla) => PRODUCT.count(charCount(form[k].trim()), BANGLA_MAX[k]);
  const tooLong = (k: keyof Bangla) => (errors[k] ? PRODUCT.tooLong(BANGLA_MAX[k]) : undefined);

  return (
    <Card
      id="bangla"
      title={
        <>
          <span lang="bn">{T.titleBn}</span> {T.titleEn}
        </>
      }
      save={{ ...mutation, saved: false }}
      // Save appears only with changes (owner, 1 Jan 2027), and stays while it runs or failed.
      onSave={canEdit && (dirty || mutation.isPending || mutation.isError) ? onSave : undefined}
    >
      <div className="-mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-body-sm text-fg-secondary">{T.help}</p>
        {showCopy ? (
          <button
            type="button"
            title={T.copyEnglishHelp}
            onClick={() => {
              setForm((f) => copyEnglish(f, product));
              fields.title_bn.current?.focus();
            }}
            className="rounded-full border border-line-default bg-surface-page px-3 py-1 text-body-sm font-semibold text-brand-primary-text hover:border-brand-primary focus-visible:shadow-focus focus-visible:outline-none"
          >
            {T.copyEnglish}
          </button>
        ) : null}
      </div>
      <Input
        label={T.name}
        ref={fields.title_bn}
        lang="bn"
        className="font-bangla"
        value={form.title_bn}
        disabled={!canEdit}
        onChange={(e) => change("title_bn", e.target.value)}
        error={tooLong("title_bn")}
        helper={form.title_bn.trim() ? count("title_bn") : `${T.nameEmpty} ${count("title_bn")}`}
      />
      <BanglaArea
        label={T.description}
        ref={fields.description_bn}
        rows={6}
        value={form.description_bn}
        disabled={!canEdit}
        onChange={(v) => change("description_bn", v)}
        error={tooLong("description_bn")}
        helper={
          form.description_bn.trim()
            ? count("description_bn")
            : `${T.descriptionEmpty} ${count("description_bn")}`
        }
      />
      <BanglaArea
        label={T.summary}
        ref={fields.summary_bn}
        rows={3}
        value={form.summary_bn}
        disabled={!canEdit}
        onChange={(v) => change("summary_bn", v)}
        error={tooLong("summary_bn")}
        helper={`${T.summaryHelp} ${count("summary_bn")}`}
      />
      {/* The card's Save row leaves with the changes: "Saved" is said here instead. */}
      <p role="status" className="text-body-sm text-status-success-text empty:hidden">
        {mutation.isSuccess && !dirty ? PRODUCT.saved : ""}
      </p>
    </Card>
  );
}

/** A multi-line Bangla field: the look of packages/ui's Input, typed with lang="bn". */
function BanglaArea({
  label,
  ref,
  rows,
  value,
  onChange,
  helper,
  error,
  disabled,
}: {
  label: string;
  ref: Ref<HTMLTextAreaElement>;
  rows: number;
  value: string;
  onChange: (value: string) => void;
  helper: string;
  error: string | undefined;
  disabled: boolean;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-body font-medium text-fg-primary">
        {label}
      </label>
      <textarea
        id={id}
        ref={ref}
        lang="bn"
        value={value}
        rows={rows}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-help${error ? ` ${id}-error` : ""}`}
        onChange={(e) => onChange(e.target.value)}
        className={
          "w-full rounded-input px-3.5 py-3 font-bangla text-body text-fg-primary outline-none focus:shadow-focus disabled:cursor-not-allowed " +
          (disabled ? "bg-surface-page " : "bg-surface-card ") +
          (error
            ? "border-2 border-status-danger"
            : "border border-line-strong focus:border-brand-primary")
        }
      />
      <p id={`${id}-help`} className="text-caption text-fg-muted">
        {helper}
      </p>
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-caption text-status-danger-text">
          {error}
        </p>
      ) : null}
    </div>
  );
}
