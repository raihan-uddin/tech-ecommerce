"use client";

import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { charCount } from "@technova/clients/content-rules";
import { Toggle } from "@technova/ui";
import { IconPlus, IconX } from "@technova/ui/icons";
import { useDeferredValue, useRef, useState, type ReactNode } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import {
  LIMITS,
  TEXT_CARDS,
  emptyFaq,
  emptySeries,
  isOtherBrands,
  textChanges,
  textErrors,
  textsOf,
  type Brand,
  type Pair,
  type TextCard,
  type TextForm,
} from "../../lib/brands.ts";
import { BRANDS, DETAILS } from "../../lib/messages.ts";
import type { OverviewRow } from "../../lib/products-list.ts";
import { safetyWords } from "../../lib/specs.ts";
import { Combobox, TextField, Textarea, type ComboOption } from "../ui/index.ts";
import { BrandCard, type Reload } from "./brand-card.tsx";

const T = BRANDS;

export type TextCardProps = {
  brand: Brand;
  /** Left out: the role may not change the texts. */
  onSave?: ((changes: Partial<TextForm>) => Promise<unknown>) | undefined;
  onReload: Reload;
};

type Fields = {
  form: TextForm;
  set: (next: Partial<TextForm>) => void;
  /** Field path ("faqs.0.a.en") → what is wrong, once a save was refused. */
  errors: Record<string, string>;
  off: boolean;
  refused: string | null;
};

/** One card of the page's texts: its own form, its own keys, its own Save. */
function PageText({
  card,
  title,
  help,
  brand,
  onSave,
  onReload,
  children,
}: TextCardProps & {
  card: TextCard;
  title: string;
  help: string;
  children: (fields: Fields) => ReactNode;
}) {
  const saved = textsOf(brand);
  const [form, setForm] = useState(saved);
  const [tried, setTried] = useState(0);
  const changes = textChanges(card, saved, form);
  const mutation = useMutation({
    mutationFn: async () => onSave?.(changes),
    onSuccess: () => setTried(0),
  });
  const errors = tried > 0 ? textErrors(changes, form) : {};
  // A warning only, as in the old admin: the save goes ahead.
  const words = [
    ...new Set(TEXT_CARDS[card].flatMap((key) => strings(form[key]).flatMap(safetyWords))),
  ];
  const refused = mutation.error instanceof ApiError ? mutation.error.detail : null;
  return (
    <BrandCard
      title={title}
      help={help}
      dirty={Object.keys(changes).length > 0}
      saving={mutation}
      tried={tried}
      fixFirst={Object.keys(errors).length > 0}
      hideError={isOtherBrands(refused)}
      onSave={
        onSave &&
        (() => {
          setTried((n) => n + 1);
          if (Object.keys(textErrors(changes, form)).length === 0) mutation.mutate();
        })
      }
      onReload={onReload}
    >
      {children({
        form,
        set: (next) => {
          setForm((f) => ({ ...f, ...next }));
          if (mutation.isSuccess || mutation.isError) mutation.reset();
        },
        errors,
        off: !onSave,
        refused,
      })}
      {words.length ? (
        <p role="status" className="text-body-sm text-status-warning-text">
          {DETAILS.safety(words)}
        </p>
      ) : null}
    </BrandCard>
  );
}

const strings = (v: unknown): string[] =>
  typeof v === "string"
    ? [v]
    : v && typeof v === "object"
      ? Object.values(v).flatMap((x) => strings(x))
      : [];

/** English and Bangla side by side; each language is a field of its own. */
function PairFields({
  label,
  name,
  value,
  onChange,
  max,
  rows,
  errors,
  off,
}: {
  label: string;
  /** Its path in the errors, e.g. `faqs.0.q`. */
  name: string;
  value: Pair;
  onChange: (value: Pair) => void;
  max: number;
  /** More than one line of text. */
  rows?: number;
  errors: Record<string, string>;
  off: boolean;
}) {
  const field = (lang: "en" | "bn") => {
    const props = {
      label: T.text.in(label, lang === "en" ? T.text.english : T.text.bangla),
      value: value[lang],
      onValueChange: (text: string) => onChange({ ...value, [lang]: text }),
      disabled: off,
      maxLength: max,
      counter: charCount,
      error: errors[`${name}.${lang}`],
      lang,
    };
    return rows ? <Textarea minRows={rows} {...props} /> : <TextField {...props} />;
  };
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {field("en")}
      {field("bn")}
    </div>
  );
}

export function IntroCard(props: TextCardProps) {
  return (
    <PageText card="intro" title={T.introCard.title} help={T.introCard.help} {...props}>
      {({ form, set, errors, off }) => (
        <PairFields
          label={T.introCard.label}
          name="description"
          value={form.description}
          onChange={(description) => set({ description })}
          max={LIMITS.intro}
          rows={3}
          errors={errors}
          off={off}
        />
      )}
    </PageText>
  );
}

export function BottomCard(props: TextCardProps) {
  return (
    <PageText card="bottom" title={T.bottom.title} help={T.bottom.help} {...props}>
      {({ form, set, errors, off }) => (
        <>
          <PairFields
            label={T.bottom.heading}
            name="bottom_heading"
            value={form.bottom_heading}
            onChange={(bottom_heading) => set({ bottom_heading })}
            max={LIMITS.bottom_heading}
            errors={errors}
            off={off}
          />
          <PairFields
            label={T.bottom.text}
            name="bottom_text"
            value={form.bottom_text}
            onChange={(bottom_text) => set({ bottom_text })}
            max={LIMITS.bottom_text}
            rows={5}
            errors={errors}
            off={off}
          />
        </>
      )}
    </PageText>
  );
}

export function FaqsCard(props: TextCardProps) {
  return (
    <PageText card="faqs" title={T.faqs.title} help={T.faqs.help(LIMITS.faqs)} {...props}>
      {({ form, set, errors, off }) => (
        <Rows
          words={T.faqs}
          items={form.faqs}
          max={LIMITS.faqs}
          empty={emptyFaq}
          onChange={(faqs) => set({ faqs })}
          error={errors.faqs}
          off={off}
        >
          {(faq, i, change) => (
            <>
              <PairFields
                label={T.faqs.question}
                name={`faqs.${i}.q`}
                value={faq.q}
                onChange={(q) => change({ ...faq, q })}
                max={LIMITS.faq_question}
                errors={errors}
                off={off}
              />
              <PairFields
                label={T.faqs.answer}
                name={`faqs.${i}.a`}
                value={faq.a}
                onChange={(a) => change({ ...faq, a })}
                max={LIMITS.faq_answer}
                rows={2}
                errors={errors}
                off={off}
              />
            </>
          )}
        </Rows>
      )}
    </PageText>
  );
}

export function SeriesCard(props: TextCardProps) {
  return (
    <PageText card="series" title={T.series.title} help={T.series.help(LIMITS.series)} {...props}>
      {({ form, set, errors, off }) => (
        <Rows
          words={T.series}
          items={form.series}
          max={LIMITS.series}
          empty={emptySeries}
          onChange={(series) => set({ series })}
          error={errors.series}
          off={off}
        >
          {(series, i, change) => (
            <>
              <PairFields
                label={T.series.name}
                name={`series.${i}.label`}
                value={series.label}
                onChange={(label) => change({ ...series, label })}
                max={LIMITS.series_label}
                errors={errors}
                off={off}
              />
              <TextField
                label={T.series.link}
                value={series.href}
                disabled={off}
                spellCheck={false}
                autoComplete="off"
                error={errors[`series.${i}.href`]}
                onValueChange={(href) => change({ ...series, href })}
              />
            </>
          )}
        </Rows>
      )}
    </PageText>
  );
}

/** Numbered rows with Add and Remove; the keyboard follows to the new row, or stays at Add. */
function Rows<T>({
  words,
  items,
  max,
  empty,
  onChange,
  error,
  off,
  children,
}: {
  words: { row: (n: number) => string; remove: (n: number) => string; add: string; none: string };
  items: readonly T[];
  max: number;
  empty: () => T;
  onChange: (items: T[]) => void;
  error?: string | undefined;
  off: boolean;
  children: (item: T, i: number, change: (item: T) => void) => ReactNode;
}) {
  const list = useRef<HTMLDivElement>(null);
  const focus = (selector: string) =>
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(selector)?.focus());
  return (
    <div ref={list} className="flex flex-col gap-4">
      {items.length === 0 ? <p className="text-body-sm text-fg-muted">{words.none}</p> : null}
      {items.map((item, i) => (
        <fieldset
          key={i}
          data-row={i}
          className="flex min-w-0 flex-col gap-3 rounded-xl border border-line-default p-3.5"
        >
          <legend className="sr-only">{words.row(i + 1)}</legend>
          <div className="flex items-center justify-between gap-2">
            <p aria-hidden className="text-body-sm font-semibold text-fg-primary">
              {words.row(i + 1)}
            </p>
            {off ? null : (
              <button
                type="button"
                aria-label={words.remove(i + 1)}
                onClick={() => {
                  onChange(items.filter((_, k) => k !== i));
                  focus("[data-add]");
                }}
                className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-fg-muted transition-colors hover:bg-status-danger-soft hover:text-status-danger-text focus-visible:outline-2 focus-visible:outline-focus-ring"
              >
                <IconX size={16} />
              </button>
            )}
          </div>
          {children(item, i, (next) => onChange(items.map((v, k) => (k === i ? next : v))))}
        </fieldset>
      ))}
      {error ? (
        <p role="alert" className="text-caption text-status-danger-text">
          {error}
        </p>
      ) : null}
      {off ? null : (
        <button
          type="button"
          data-add
          // Not `disabled`: after the last row it would lose the keyboard.
          aria-disabled={items.length >= max || undefined}
          onClick={() => {
            if (items.length >= max) return;
            onChange([...items, empty()]);
            focus(`[data-row="${items.length}"] :is(input, textarea)`);
          }}
          className="inline-flex w-fit items-center gap-1.5 rounded-full px-3 py-1.5 text-body-sm font-semibold text-brand-primary-text transition-colors hover:bg-brand-primary-soft focus-visible:outline-2 focus-visible:outline-focus-ring aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        >
          <IconPlus size={16} />
          {words.add}
        </button>
      )}
    </div>
  );
}

export function BadgesCard(props: TextCardProps) {
  const { name } = props.brand;
  return (
    <PageText card="badges" title={T.badges.title} help={T.badges.help} {...props}>
      {({ form, set, off }) => (
        <>
          <Toggle
            label={T.badges.partner}
            meta={T.badges.partnerHelp(name)}
            checked={form.official_partner}
            disabled={off}
            onChange={(e) => set({ official_partner: e.target.checked })}
          />
          <Toggle
            label={T.badges.genuine}
            meta={T.badges.genuineHelp(name)}
            checked={form.genuine}
            disabled={off}
            onChange={(e) => set({ genuine: e.target.checked })}
          />
        </>
      )}
    </PageText>
  );
}

const FOUND = 50;

/** Products of this brand the shop sells, by name; the brand keeps their addresses, in order. */
export function BestSellersCard(props: TextCardProps) {
  const { id } = props.brand;
  const [typed, setTyped] = useState("");
  const q = useDeferredValue(typed.trim().slice(0, 100));
  const query = new URLSearchParams({ tab: "published", limit: String(FOUND), brand: id });
  if (q) query.set("q", q);
  const path = `/admin/products-overview?${query.toString()}` as const;
  const found = useQuery({
    queryKey: ["brand-products", path],
    queryFn: () =>
      adminFetch<{ products: (OverviewRow & { handle: string })[]; count: number }>(path),
    placeholderData: keepPreviousData,
  });
  // A picked product keeps its name while the list shows another search.
  const seen = useRef(new Map<string, ComboOption>());
  const page = (found.data?.products ?? []).map((p) => {
    const option = { value: p.handle, label: p.title };
    seen.current.set(p.handle, option);
    return option;
  });
  const here = new Set(page.map((o) => o.value));
  return (
    <PageText card="best" title={T.best.title} help={T.best.help} {...props}>
      {({ form, set, errors, off, refused }) => (
        <Combobox
          multiple
          label={T.best.label}
          placeholder={T.best.placeholder}
          noMatch={found.isError ? T.best.loadError : T.best.noMatch}
          options={[
            ...page,
            ...form.best_sellers.flatMap((h) => (here.has(h) ? [] : (seen.current.get(h) ?? []))),
          ]}
          value={form.best_sellers}
          onChange={(best_sellers) => set({ best_sellers })}
          onQuery={setTyped}
          loading={q !== typed.trim().slice(0, 100) || found.isPlaceholderData}
          {...(found.data && found.data.count > FOUND ? { more: T.best.more } : {})}
          disabled={off}
          error={
            errors.best_sellers ??
            (isOtherBrands(refused) ? T.best.refused : found.isError ? T.best.loadError : null)
          }
        />
      )}
    </PageText>
  );
}

export function SeoCard(props: TextCardProps) {
  return (
    <PageText card="seo" title={T.seo.title} help={T.seo.help} {...props}>
      {({ form, set, errors, off }) => {
        // These texts are two keys of their own, not a pair: the same look, each with its path.
        const two = (key: "seo_title" | "seo_description") => ({
          name: key,
          value: { en: form[key], bn: form[`${key}_bn`] },
          onChange: (v: Pair) => set({ [key]: v.en, [`${key}_bn`]: v.bn }),
          max: LIMITS[key],
          errors: { [`${key}.en`]: errors[key] ?? "", [`${key}.bn`]: errors[`${key}_bn`] ?? "" },
          off,
        });
        return (
          <>
            <PairFields label={T.seo.titleLabel} {...two("seo_title")} />
            <PairFields label={T.seo.descriptionLabel} rows={2} {...two("seo_description")} />
            <TextField
              label={T.seo.image}
              helper={T.seo.imageHelp}
              value={form.og_image}
              disabled={off}
              spellCheck={false}
              autoComplete="off"
              error={errors.og_image}
              onValueChange={(og_image) => set({ og_image })}
            />
          </>
        );
      }}
    </PageText>
  );
}
