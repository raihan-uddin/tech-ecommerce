"use client";

import { useMutation } from "@tanstack/react-query";
import { charCount } from "@technova/clients/content-rules";
import { useId, useRef, useState, type Ref } from "react";
import { ApiError } from "../../lib/api-state.ts";
import { PRODUCT } from "../../lib/messages.ts";
import {
  basicsChanges,
  basicsErrors,
  basicsOf,
  DESCRIPTION_MAX,
  NAME_MAX,
  type Basics,
  type BasicsErrors,
  SECTION,
} from "../../lib/product.ts";
import { Textarea, TextField } from "../ui/index.ts";
import { Card } from "./card.tsx";
import { PhotoStrip } from "./photos-card.tsx";
import { PriceTiles } from "./price-tiles.tsx";
import { useProduct } from "./context.ts";

const T = PRODUCT.basics;

/**
 * B06 Basics (149:2614): the photo strip, name, description and page address (one Save, shown
 * only while one of the three changed), then the price tiles.
 */
export function BasicsCard() {
  const { product, rights, save } = useProduct();
  const [saved, setSaved] = useState<Basics>(() => basicsOf(product));
  const [form, setForm] = useState<Basics>(saved);
  const [errors, setErrors] = useState<BasicsErrors>({});
  // The API refused a save that changed the address: most likely the address (issue 2400).
  const [handleRefused, setHandleRefused] = useState(false);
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
    onError: (e) => {
      if (e instanceof ApiError && e.status === 400 && "handle" in basicsChanges(saved, form)) {
        setHandleRefused(true);
        fields.handle.current?.focus();
      }
    },
  });
  const dirty = Object.keys(basicsChanges(saved, form)).length > 0;

  // The photo library's "Load again" reads the product without filling this card anew (issue
  // 2450): without unsaved changes the fields follow it.
  const [seen, setSeen] = useState(product);
  if (product !== seen && !mutation.isPending) {
    setSeen(product);
    if (!dirty) {
      const now = basicsOf(product);
      setSaved(now);
      setForm(now);
    }
  }

  function change(field: keyof Basics, value: string) {
    setForm((f) => ({ ...f, [field]: value }));
    if (errors[field]) setErrors((e) => ({ ...e, [field]: undefined }));
    if (field === "handle") setHandleRefused(false);
    if (mutation.isSuccess || mutation.isError) mutation.reset();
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
    if (!dirty) return;
    mutation.mutate();
  }

  const handleChanged = form.handle.trim() !== saved.handle && form.handle.trim() !== "";
  return (
    <Card
      id={SECTION.basics}
      title={T.title}
      save={{ ...mutation, saved: mutation.isSuccess }}
      dirty={dirty}
      onSave={rights.text ? onSave : undefined}
      before={<PhotoStrip />}
      after={<PriceTiles />}
    >
      <TextField
        label={T.name}
        ref={fields.title}
        value={form.title}
        required
        counter={charCount}
        maxLength={NAME_MAX}
        disabled={!rights.text}
        onValueChange={(v) => change("title", v)}
        error={
          errors.title === "required"
            ? T.nameRequired
            : errors.title === "too_long"
              ? PRODUCT.tooLong(NAME_MAX)
              : undefined
        }
      />
      <Textarea
        label={T.description}
        ref={fields.description}
        value={form.description}
        minRows={4}
        counter={charCount}
        maxLength={DESCRIPTION_MAX}
        disabled={!rights.text}
        onValueChange={(v) => change("description", v)}
        helper={T.descriptionHelp}
        error={errors.description ? PRODUCT.tooLong(DESCRIPTION_MAX) : undefined}
      />
      <TextField
        label={T.handle}
        ref={fields.handle}
        value={form.handle}
        required
        // The address is not content: the route table asks catalogue.edit for it.
        disabled={!rights.edit}
        onValueChange={(v) => change("handle", v)}
        error={errors.handle ? T.handleRequired : handleRefused ? T.handleRefused : undefined}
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
