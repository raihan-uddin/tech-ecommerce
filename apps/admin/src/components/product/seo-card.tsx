"use client";

import { Button, cx, Input, Modal } from "@technova/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { PRODUCT, SEO } from "../../lib/messages.ts";
import { photosOf, PHOTO_FIELDS, type PhotoProduct } from "../../lib/photos.ts";
import { productPath, type Product } from "../../lib/product.ts";
import { useSettled } from "../../lib/use-settled.ts";
import {
  afterSave,
  descriptionSuggestion,
  previewsOf,
  SEO_KEYS,
  seoChanges,
  seoCounter,
  seoErrors,
  seoFormOf,
  seoPath,
  sharingImageSrc,
  titleBnSuggestion,
  titleSuggestion,
  type Preview,
  type SeoForm,
  type SeoKey,
} from "../../lib/seo.ts";
import { QueryView } from "../screen-state.tsx";
import { Card } from "./card.tsx";
import { useProduct } from "./context.ts";
import { useLeaveWarning } from "./use-leave-warning.ts";

type TextKey = Exclude<SeoKey, "og_image">;
type Me = { permissions: string[] };

const TONE = {
  ok: "text-status-success-text",
  warn: "text-status-warning-text",
  error: "text-status-danger-text",
} as const;

/**
 * Search appearance (issue 2362, A05 143:414): the search title and description in English and
 * বাংলা with live counters and suggestions, the sharing image, and the English and Bangla Google
 * previews. Saved through `POST /admin/products/:id/seo`; Save shows only while something changed.
 */
export function SeoCard({ storeHost }: { storeHost: string }) {
  const { product, rights, send } = useProduct();
  const qc = useQueryClient();
  const [saved, setSaved] = useState<SeoForm>(() => seoFormOf(product.metadata));
  const [form, setForm] = useState<SeoForm>(saved);
  const patch = seoChanges(saved, form);
  const dirty = Object.keys(patch).length > 0;
  const errors = seoErrors(patch);
  const fields = useRef<Partial<Record<SeoKey, HTMLInputElement | HTMLTextAreaElement | null>>>({});
  useLeaveWarning(dirty);

  const mutation = useMutation({
    mutationFn: async (sent: Partial<SeoForm>) => {
      await send(seoPath(product.id), sent);
      // `send` read the product again: what the server stored.
      const fresh = qc.getQueryData<{ product: Product }>(["product", product.id])?.product;
      const stored = seoFormOf(fresh?.metadata);
      setSaved((s) => ({ ...s, ...afterSave(s, sent, stored).saved }));
      setForm((f) => afterSave(f, sent, stored).form);
    },
  });

  function change(key: SeoKey, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
    if (mutation.isSuccess) mutation.reset();
  }

  function onSave() {
    const first = SEO_KEYS.find((k) => errors[k]);
    if (first) {
      fields.current[first]?.focus();
      return;
    }
    if (dirty) mutation.mutate(patch);
  }

  const canEdit = rights.text;
  const field = (key: TextKey, label: string, suggestion: string | null, multiline = false) => (
    <SeoField
      key={key}
      name={key}
      label={label}
      value={form[key]}
      multiline={multiline}
      disabled={!canEdit}
      suggestion={canEdit ? suggestion : null}
      fallback={key.endsWith("_bn") ? SEO.fallbackBn : undefined}
      problem={errors[key]}
      inputRef={(el) => {
        fields.current[key] = el;
      }}
      onChange={(v) => change(key, v)}
    />
  );

  const previews = previewsOf(form, product, storeHost);
  return (
    <Card
      id="seo"
      title={SEO.title}
      save={{ ...mutation, saved: mutation.isSuccess }}
      // Save only while something changed (owner, 1 Jan 2027); kept while a save runs or failed.
      onSave={canEdit && (dirty || mutation.isPending) ? onSave : undefined}
    >
      <p className="text-body-sm text-fg-secondary">{SEO.help}</p>
      {field("seo_title", SEO.titleEn, titleSuggestion(product, form.seo_title))}
      {field("seo_title_bn", SEO.titleBn, titleBnSuggestion(product, form.seo_title_bn))}
      {field(
        "seo_description",
        SEO.descriptionEn,
        descriptionSuggestion(product, form.seo_description),
        true,
      )}
      {field("seo_description_bn", SEO.descriptionBn, null, true)}
      <SharingImage
        value={form.og_image}
        storeHost={storeHost}
        disabled={!canEdit}
        problem={errors.og_image}
        inputRef={(el) => {
          fields.current.og_image = el;
        }}
        onChange={(v) => change("og_image", v)}
      />
      <div className="flex flex-col gap-3">
        {previews.map((p) => (
          <SerpPreview key={p.lang} preview={p} />
        ))}
      </div>
      {dirty && SEO_KEYS.some((k) => errors[k]) ? (
        <p className="text-body-sm text-status-danger-text">{SEO.fixFirst}</p>
      ) : null}
      {/* The card's own Save row goes with the last change: "Saved" stays here. */}
      {!dirty && mutation.isSuccess ? (
        <p role="status" className="text-body-sm text-status-success-text">
          {PRODUCT.saved}
        </p>
      ) : null}
    </Card>
  );
}

function SeoField({
  name,
  label,
  value,
  multiline,
  disabled,
  suggestion,
  fallback,
  problem,
  inputRef,
  onChange,
}: {
  name: TextKey;
  label: string;
  value: string;
  multiline: boolean;
  disabled: boolean;
  suggestion: string | null;
  fallback: string | undefined;
  problem: keyof typeof SEO.problems | undefined;
  inputRef: (el: HTMLInputElement | HTMLTextAreaElement | null) => void;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const counter = seoCounter(name, value);
  const tone = problem ? "error" : counter.tone;
  const describedBy = [`${id}-count`, `${id}-help`, problem ? `${id}-error` : ""]
    .filter(Boolean)
    .join(" ");
  const box = cx(
    "w-full rounded-input px-3.5 py-3 text-body text-fg-primary outline-none focus:shadow-focus disabled:cursor-not-allowed",
    disabled ? "bg-surface-page" : "bg-surface-card",
    problem
      ? "border-2 border-status-danger"
      : disabled
        ? "border border-line-default"
        : "border border-line-strong focus:border-brand-primary",
  );
  const common = {
    id,
    value,
    disabled,
    lang: name.endsWith("_bn") ? "bn" : undefined,
    "aria-invalid": problem ? true : undefined,
    "aria-describedby": describedBy,
  } as const;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline gap-2">
        <label htmlFor={id} className="min-w-0 flex-1 text-body font-medium text-fg-primary">
          {label}
        </label>
        <span
          id={`${id}-count`}
          data-testid={`count-${name}`}
          data-tone={tone}
          className={cx("shrink-0 text-caption font-semibold tabular-nums", TONE[tone])}
        >
          {SEO.counter(counter.count, counter.shown)}
        </span>
      </div>
      {multiline ? (
        <textarea
          {...common}
          ref={inputRef}
          rows={3}
          onChange={(e) => onChange(e.target.value)}
          className={cx(box, "field-sizing-content min-h-20 resize-y")}
        />
      ) : (
        <input
          {...common}
          ref={inputRef}
          type="text"
          onChange={(e) => onChange(e.target.value)}
          className={box}
        />
      )}
      {suggestion ? (
        <button
          type="button"
          onClick={() => onChange(suggestion)}
          className="flex max-w-full items-start gap-1.5 self-start rounded-lg bg-brand-primary-soft px-3 py-1 text-left text-caption font-semibold text-brand-primary-text focus-visible:shadow-focus focus-visible:outline-none"
        >
          <span aria-hidden="true">✦</span>
          <span className="sr-only">{SEO.suggestion(suggestion)}</span>
          <span aria-hidden="true" className="shrink-0">
            {SEO.suggest}:
          </span>
          <span aria-hidden="true" className="line-clamp-2 min-w-0 font-normal break-words">
            {suggestion}
          </span>
        </button>
      ) : null}
      <p id={`${id}-help`} className="text-caption text-fg-muted">
        {fallback && !value.trim() ? `${fallback} ` : ""}
        {SEO.counterHelp[tone]}
      </p>
      {problem ? (
        <p id={`${id}-error`} role="alert" className="text-caption text-status-danger-text">
          {SEO.problems[problem]}
        </p>
      ) : null}
    </div>
  );
}

function SharingImage({
  value,
  storeHost,
  disabled,
  problem,
  inputRef,
  onChange,
}: {
  value: string;
  storeHost: string;
  disabled: boolean;
  problem: keyof typeof SEO.problems | undefined;
  inputRef: (el: HTMLInputElement | null) => void;
  onChange: (value: string) => void;
}) {
  const { product } = useProduct();
  const T = SEO.image;
  const [picking, setPicking] = useState(false);
  // The same read as the photos card, so it is asked once.
  const photos = useQuery({
    queryKey: ["product", product.id, "photos"],
    queryFn: () => adminFetch<{ product: PhotoProduct }>(productPath(product.id, PHOTO_FIELDS)),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const me = useQuery({
    queryKey: ["me"],
    queryFn: () => adminFetch<Me>("/admin/me/permissions"),
    enabled: !disabled,
  });
  const canPick = !disabled && (me.data?.permissions ?? []).includes("media.view");
  const list = photos.data ? photosOf(photos.data.product) : [];
  const current = value.trim();
  const groupId = useId();

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <p className="text-body font-medium text-fg-primary">{T.label}</p>
        <p className="text-caption text-fg-muted">{T.help}</p>
      </div>
      <div className="flex flex-wrap items-start gap-3">
        {current && !problem ? (
          // A new address is a new attempt: the note of a broken one goes with it.
          <SharePreview key={current} src={sharingImageSrc(current, storeHost)} />
        ) : (
          <div className="flex aspect-video w-48 items-center justify-center rounded-lg border border-dashed border-line-strong bg-surface-page p-2 text-center text-caption text-fg-muted">
            {T.none}
          </div>
        )}
        {!disabled && list.length ? (
          <div className="flex flex-col gap-1.5">
            <p id={groupId} className="text-caption text-fg-secondary">
              {T.fromPhotos}
            </p>
            <ul aria-labelledby={groupId} className="flex flex-wrap gap-2">
              {list.map((photo, i) => (
                <li key={photo.url}>
                  <button
                    type="button"
                    aria-pressed={current === photo.url}
                    aria-label={T.usePhoto(i + 1)}
                    onClick={() => onChange(photo.url)}
                    className={cx(
                      "flex size-14 items-center justify-center overflow-hidden rounded-lg border bg-surface-page focus-visible:shadow-focus focus-visible:outline-none",
                      current === photo.url
                        ? "border-2 border-brand-primary"
                        : "border-line-default hover:border-line-strong",
                    )}
                  >
                    <img src={photo.url} alt="" className="size-full object-contain" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <Input
          ref={inputRef}
          className="min-w-0 flex-1 basis-64"
          label={T.link}
          value={value}
          disabled={disabled}
          placeholder="https://"
          inputMode="url"
          onChange={(e) => onChange(e.target.value)}
          error={problem ? SEO.problems[problem] : undefined}
        />
        {canPick ? (
          <Button variant="secondary" onClick={() => setPicking(true)}>
            {T.library}
          </Button>
        ) : null}
        {!disabled && current ? (
          <Button variant="ghost" onClick={() => onChange("")}>
            {T.clear}
          </Button>
        ) : null}
      </div>
      {picking ? (
        <LibraryPicker
          onClose={() => setPicking(false)}
          onPick={(url) => {
            onChange(url);
            setPicking(false);
          }}
        />
      ) : null}
    </div>
  );
}

const PAGE = 24;
type MediaItem = { id: string; url: string; filename: string };

/** One image from the Media library: search, then press it. Nothing is saved until Save. */
function LibraryPicker({
  onClose,
  onPick,
}: {
  onClose: () => void;
  onPick: (url: string) => void;
}) {
  const L = SEO.library;
  const [search, setSearch] = useState("");
  const q = useSettled(search.trim(), 500);
  const [offset, setOffset] = useState(0);
  const list = useQuery({
    queryKey: ["media", "picker", q, offset],
    queryFn: () =>
      adminFetch<{ items: MediaItem[]; count: number }>(
        `/admin/media?kind=image&limit=${PAGE}&offset=${offset}${q ? `&q=${encodeURIComponent(q)}` : ""}`,
      ),
  });
  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={L.title}
      closeLabel={L.cancel}
      footer={
        <div className="flex justify-end">
          <Button variant="secondary" onClick={onClose}>
            {L.cancel}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <Input
          type="search"
          label={L.search}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setOffset(0);
          }}
        />
        <QueryView query={list} isEmpty={(d) => d.items.length === 0} empty={{ title: L.noMatch }}>
          {(data) => (
            <>
              <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">
                {data.items.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => onPick(item.url)}
                      className="flex w-full flex-col gap-2 rounded-lg border border-line-default p-2 text-left hover:border-brand-primary focus-visible:shadow-focus focus-visible:outline-none"
                    >
                      <img
                        src={item.url}
                        alt=""
                        loading="lazy"
                        className="aspect-square w-full rounded-md bg-surface-page object-contain"
                      />
                      <span className="text-caption break-all text-fg-secondary">
                        <span className="sr-only">{L.use(item.filename)}</span>
                        <span aria-hidden="true">{item.filename}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <div className="flex justify-end gap-2">
                <Button
                  variant="secondary"
                  disabled={offset === 0}
                  onClick={() => setOffset(Math.max(0, offset - PAGE))}
                >
                  {L.previous}
                </Button>
                <Button
                  variant="secondary"
                  disabled={offset + PAGE >= data.count}
                  onClick={() => setOffset(offset + PAGE)}
                >
                  {L.next}
                </Button>
              </div>
            </>
          )}
        </QueryView>
      </div>
    </Modal>
  );
}

function SharePreview({ src }: { src: string | null }) {
  const T = SEO.image;
  const [broken, setBroken] = useState(false);
  if (!src || broken) {
    return (
      <div
        role="note"
        className="flex aspect-video w-48 items-center justify-center rounded-lg border border-line-default bg-surface-page p-2 text-center text-caption text-fg-muted"
      >
        {T.noPreview}
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={T.current}
      onError={() => setBroken(true)}
      className="aspect-video w-48 rounded-lg border border-line-default bg-surface-page object-contain"
    />
  );
}

function SerpPreview({ preview }: { preview: Preview }) {
  return (
    <div
      data-testid={`serp-preview-${preview.lang}`}
      lang={preview.lang}
      className="flex min-w-0 flex-col gap-1 rounded-tile bg-surface-page p-4"
    >
      <p className="text-caption text-fg-muted" lang="en">
        {SEO.preview.title} · {SEO.preview[preview.lang]}
      </p>
      <p className="text-body-sm break-all text-fg-secondary">{preview.url}</p>
      <p className="text-body-lg font-medium break-words text-brand-primary-text">
        {preview.title}
      </p>
      <p className="text-body-sm break-words text-fg-secondary">{preview.description}</p>
    </div>
  );
}
