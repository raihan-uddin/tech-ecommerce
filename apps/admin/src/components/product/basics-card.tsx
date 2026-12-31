"use client";

import { Input } from "@technova/ui";
import { charCount } from "@technova/clients/content-rules";
import { useMutation } from "@tanstack/react-query";
import { useId, useRef, useState, type Ref } from "react";
import { PRODUCT } from "../../lib/messages.ts";
import {
  basicsChanges,
  basicsErrors,
  basicsOf,
  DESCRIPTION_MAX,
  NAME_MAX,
  type Basics,
  type BasicsErrors,
} from "../../lib/product.ts";
import { Card } from "./card.tsx";
import { PriceTiles } from "./price-tiles.tsx";
import { useProduct } from "./context.ts";

const T = PRODUCT.basics;

/** Photo, name, description and the page address; one Save for all three. */
export function BasicsCard() {
  const { product, rights, save } = useProduct();
  const [saved, setSaved] = useState<Basics>(() => basicsOf(product));
  const [form, setForm] = useState<Basics>(saved);
  const [errors, setErrors] = useState<BasicsErrors>({});
  const fields = {
    title: useRef<HTMLInputElement>(null),
    description: useRef<HTMLTextAreaElement>(null),
    handle: useRef<HTMLInputElement>(null),
  };
  const mutation = useMutation({
    mutationFn: async () => {
      await save(basicsChanges(saved, form));
      setSaved({ ...form, title: form.title.trim(), handle: form.handle.trim() });
    },
  });

  function change(field: keyof Basics, value: string) {
    setForm((f) => ({ ...f, [field]: value }));
    if (errors[field]) setErrors((e) => ({ ...e, [field]: undefined }));
    if (mutation.isSuccess) mutation.reset();
  }

  function onSave() {
    const found = basicsErrors(form);
    setErrors(found);
    // Focus goes to the first field refused, in the card's order.
    const first = (["title", "description", "handle"] as const).find((f) => found[f]);
    if (first) {
      fields[first].current?.focus();
      return;
    }
    if (!Object.keys(basicsChanges(saved, form)).length) return;
    mutation.mutate();
  }

  const handleChanged = form.handle.trim() !== saved.handle && form.handle.trim() !== "";
  return (
    <Card
      title={T.title}
      save={{ ...mutation, saved: mutation.isSuccess }}
      onSave={rights.text ? onSave : undefined}
      after={<PriceTiles />}
    >
      {product.thumbnail ? (
        <img
          src={product.thumbnail}
          alt={PRODUCT.photoAlt(product.title)}
          className="size-24 rounded-lg border border-line-default bg-surface-page object-contain"
        />
      ) : (
        <div className="flex size-24 items-center justify-center rounded-lg border border-dashed border-line-strong bg-surface-page p-2 text-center text-caption text-fg-muted">
          {PRODUCT.noPhoto}
        </div>
      )}
      <Input
        label={T.name}
        ref={fields.title}
        value={form.title}
        required
        disabled={!rights.text}
        onChange={(e) => change("title", e.target.value)}
        error={
          errors.title === "required"
            ? T.nameRequired
            : errors.title === "too_long"
              ? PRODUCT.tooLong(NAME_MAX)
              : undefined
        }
        helper={PRODUCT.count(charCount(form.title), NAME_MAX)}
      />
      <TextArea
        label={T.description}
        ref={fields.description}
        value={form.description}
        disabled={!rights.text}
        onChange={(v) => change("description", v)}
        helper={`${T.descriptionHelp} ${PRODUCT.count(charCount(form.description), DESCRIPTION_MAX)}`}
        error={errors.description ? PRODUCT.tooLong(DESCRIPTION_MAX) : undefined}
      />
      <Input
        label={T.handle}
        ref={fields.handle}
        value={form.handle}
        required
        // The address is not content: the route table asks catalogue.edit for it.
        disabled={!rights.edit}
        onChange={(e) => change("handle", e.target.value)}
        error={errors.handle ? T.handleRequired : undefined}
        helper={handleChanged ? T.handleChanged(saved.handle) : T.handleHelp}
      />
    </Card>
  );
}

/** packages/ui has no multi-line field yet: the same label, box and help as its Input. */
export function TextArea({
  label,
  ref,
  value,
  onChange,
  helper,
  error,
  disabled,
}: {
  label: string;
  ref: Ref<HTMLTextAreaElement>;
  value: string;
  onChange: (value: string) => void;
  helper: string;
  error?: string | undefined;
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
        value={value}
        rows={8}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-help${error ? ` ${id}-error` : ""}`}
        onChange={(e) => onChange(e.target.value)}
        className={
          "w-full rounded-input px-3.5 py-3 text-body text-fg-primary outline-none focus:shadow-focus disabled:cursor-not-allowed " +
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
