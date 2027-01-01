"use client";

import {
  charCount,
  SERP_DESCRIPTION_CHARS,
  SERP_TITLE_CHARS,
} from "@technova/clients/content-rules";
import { Alert, Toggle } from "@technova/ui";
import { IconPlus, IconTrash } from "@technova/ui/icons";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  checkContent,
  CONTENT_KEYS,
  CONTENT_LIMITS as L,
  contentOf,
  contentPatch,
  contentPath,
  emptyFaq,
  filledFaqs,
  type CategoryDetail,
  type ContentForm,
  type ContentKey,
  type ContentProblem,
  type Faq,
  type Pair,
} from "../../lib/categories.ts";
import { CATEGORIES as T } from "../../lib/messages.ts";
import { useLeaveWarning } from "../product/use-leave-warning.ts";
import { Card, pillClass, Textarea, TextField } from "../ui/index.ts";
import { CategorySaveError, useEditing } from "./category-panel.tsx";
import { IconButton } from "./icon-button.tsx";
import { IconSelect } from "./icon-select.tsx";

const BN = { lang: "bn", className: "font-bangla" } as const;

type Draft = {
  form: ContentForm;
  set: (next: Partial<ContentForm>) => void;
  /** The sentence for a field ("seo_title", "faqs.0.a.en") the last Save found wrong. */
  problem: (path: string) => string | null;
  canEdit: boolean;
};

/** The category page's own text (`POST /admin/categories/:id/content`), a card per subject. */
export function ContentCards({
  category,
  canEdit,
}: {
  category: CategoryDetail;
  canEdit: boolean;
}) {
  const props = { category, canEdit };
  return (
    <>
      <ContentCard {...props} title={T.text.title} help={T.text.help} keys={CONTENT_KEYS.text}>
        {(d) => <PageText {...d} />}
      </ContentCard>
      <ContentCard {...props} title={T.seo.title} help={T.seo.help} keys={CONTENT_KEYS.seo}>
        {(d) => <Seo {...d} />}
      </ContentCard>
      <ContentCard {...props} title={T.menus.title} keys={CONTENT_KEYS.menus}>
        {(d) => <Menus {...d} />}
      </ContentCard>
    </>
  );
}

function ContentCard({
  category,
  canEdit,
  title,
  help,
  keys,
  children,
}: {
  category: CategoryDetail;
  canEdit: boolean;
  title: string;
  help?: string;
  keys: readonly ContentKey[];
  children: (draft: Draft) => ReactNode;
}) {
  const { save } = useEditing();
  const [saved, setSaved] = useState(() => contentOf(category));
  const [form, setForm] = useState(saved);
  const [errors, setErrors] = useState<Partial<Record<string, ContentProblem>>>({});
  const box = useRef<HTMLDivElement>(null);
  const dirty = Object.keys(contentPatch(saved, form, keys)).length > 0;
  useLeaveWarning(dirty);
  const mutation = useMutation({
    mutationFn: (sent: Partial<ContentForm>) => save(contentPath(category.id), sent),
    onSuccess: (_answer, sent) => {
      setSaved((s) => ({ ...s, ...sent }));
      setForm((f) => ({ ...f, ...sent }));
    },
  });
  const wrong = Object.keys(errors).length > 0;
  useEffect(() => {
    if (wrong) box.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [wrong, errors]);
  function onSave() {
    // Empty questions go first, so an error names the question on the screen.
    const now = { ...form, faqs: filledFaqs(form.faqs) };
    setForm(now);
    const check = checkContent(contentPatch(saved, now, keys));
    setErrors(check.ok ? {} : check.errors);
    if (check.ok) mutation.mutate(check.value);
  }
  return (
    <Card
      title={title}
      save={{ dirty, pending: mutation.isPending, saved: mutation.isSuccess, onSave }}
    >
      {help ? <p className="text-body-sm text-fg-secondary">{help}</p> : null}
      <div ref={box} className="flex flex-col gap-3.5">
        <fieldset disabled={!canEdit || mutation.isPending} className="contents">
          {children({
            form,
            canEdit,
            set: (next) => {
              setForm((f) => ({ ...f, ...next }));
              if (wrong) setErrors({});
              if (mutation.isSuccess) mutation.reset();
            },
            problem: (path) => {
              const found = errors[path];
              return found ? T.problems[found] : null;
            },
          })}
        </fieldset>
      </div>
      {wrong ? (
        <Alert variant="error" live>
          {T.fix}
        </Alert>
      ) : null}
      <CategorySaveError error={mutation.error} />
    </Card>
  );
}

/** English and Bangla side by side where there is room. */
const Two = ({ children }: { children: ReactNode }) => (
  <div className="grid gap-3.5 xl:grid-cols-2">{children}</div>
);

function PageText({ form, set, problem, canEdit }: Draft) {
  const X = T.text;
  const faqs = form.faqs;
  const setFaq = (i: number, part: "q" | "a", next: Partial<Pair>) =>
    set({
      faqs: faqs.map((f, at): Faq => (at === i ? { ...f, [part]: { ...f[part], ...next } } : f)),
    });
  const list = useRef<HTMLDivElement>(null);
  const added = useRef(false);
  useEffect(() => {
    if (!added.current) return;
    added.current = false;
    list.current?.querySelector<HTMLElement>("[role=group]:last-of-type input")?.focus();
  }, [faqs.length]);
  return (
    <>
      <TextField
        label={X.nameBn}
        helper={X.nameBnHelp}
        {...BN}
        counter={charCount}
        maxLength={L.name}
        value={form.name_bn}
        onValueChange={(name_bn) => set({ name_bn })}
        error={problem("name_bn")}
      />
      <Two>
        <Textarea
          label={X.intro}
          helper={X.introHelp}
          counter={charCount}
          maxLength={L.intro}
          value={form.description}
          onValueChange={(description) => set({ description })}
          error={problem("description")}
        />
        <Textarea
          label={X.introBn}
          {...BN}
          counter={charCount}
          maxLength={L.intro}
          value={form.description_bn}
          onValueChange={(description_bn) => set({ description_bn })}
          error={problem("description_bn")}
        />
      </Two>
      <Two>
        <TextField
          label={X.bottomHeading}
          counter={charCount}
          maxLength={L.bottom_heading}
          value={form.bottom_heading.en}
          onValueChange={(en) => set({ bottom_heading: { ...form.bottom_heading, en } })}
          error={problem("bottom_heading.en")}
        />
        <TextField
          label={X.bottomHeadingBn}
          {...BN}
          counter={charCount}
          maxLength={L.bottom_heading}
          value={form.bottom_heading.bn}
          onValueChange={(bn) => set({ bottom_heading: { ...form.bottom_heading, bn } })}
          error={problem("bottom_heading.bn")}
        />
        <Textarea
          label={X.bottomText}
          helper={X.bottomHelp}
          counter={charCount}
          maxLength={L.bottom_text}
          value={form.bottom_text.en}
          onValueChange={(en) => set({ bottom_text: { ...form.bottom_text, en } })}
          error={problem("bottom_text.en")}
        />
        <Textarea
          label={X.bottomTextBn}
          {...BN}
          counter={charCount}
          maxLength={L.bottom_text}
          value={form.bottom_text.bn}
          onValueChange={(bn) => set({ bottom_text: { ...form.bottom_text, bn } })}
          error={problem("bottom_text.bn")}
        />
      </Two>
      <div ref={list} tabIndex={-1} className="flex flex-col gap-3.5 outline-none">
        <div>
          <h3 className="text-body font-semibold text-fg-primary">{X.faqs}</h3>
          <p className="text-caption text-fg-muted">{X.faqsHelp(L.faqs)}</p>
        </div>
        {faqs.map((faq, i) => (
          <div
            key={i}
            role="group"
            aria-label={X.faqGroup(i + 1)}
            className="flex items-start gap-2 rounded-xl border border-line-default p-3"
          >
            <div className="min-w-0 flex-1">
              <Two>
                <TextField
                  label={X.question(i + 1)}
                  counter={charCount}
                  maxLength={L.faq_question}
                  value={faq.q.en}
                  onValueChange={(en) => setFaq(i, "q", { en })}
                  error={problem(`faqs.${i}.q.en`) ?? problem(`faqs.${i}.q`)}
                />
                <TextField
                  label={X.questionBn(i + 1)}
                  {...BN}
                  counter={charCount}
                  maxLength={L.faq_question}
                  value={faq.q.bn}
                  onValueChange={(bn) => setFaq(i, "q", { bn })}
                  error={problem(`faqs.${i}.q.bn`)}
                />
                <Textarea
                  label={X.answer(i + 1)}
                  counter={charCount}
                  maxLength={L.faq_answer}
                  value={faq.a.en}
                  onValueChange={(en) => setFaq(i, "a", { en })}
                  error={problem(`faqs.${i}.a.en`)}
                />
                <Textarea
                  label={X.answerBn(i + 1)}
                  {...BN}
                  counter={charCount}
                  maxLength={L.faq_answer}
                  value={faq.a.bn}
                  onValueChange={(bn) => setFaq(i, "a", { bn })}
                  error={problem(`faqs.${i}.a.bn`)}
                />
              </Two>
            </div>
            {canEdit ? (
              <IconButton
                label={X.removeFaq(i + 1)}
                onClick={() => {
                  set({ faqs: faqs.filter((_, at) => at !== i) });
                  list.current?.focus();
                }}
              >
                <IconTrash size={16} />
              </IconButton>
            ) : null}
          </div>
        ))}
        {canEdit && faqs.length < L.faqs ? (
          <button
            type="button"
            className={`${pillClass("secondary")} self-start`}
            onClick={() => {
              added.current = true;
              set({ faqs: [...faqs, emptyFaq()] });
            }}
          >
            <IconPlus size={16} /> {X.addFaq}
          </button>
        ) : null}
      </div>
    </>
  );
}

function Seo({ form, set, problem }: Draft) {
  const X = T.seo;
  return (
    <>
      <Two>
        <TextField
          label={X.seoTitle}
          counter={charCount}
          softLimit={SERP_TITLE_CHARS}
          value={form.seo_title}
          onValueChange={(seo_title) => set({ seo_title })}
          error={problem("seo_title")}
        />
        <TextField
          label={X.seoTitleBn}
          {...BN}
          counter={charCount}
          softLimit={SERP_TITLE_CHARS}
          value={form.seo_title_bn}
          onValueChange={(seo_title_bn) => set({ seo_title_bn })}
          error={problem("seo_title_bn")}
        />
        <Textarea
          label={X.description}
          counter={charCount}
          softLimit={SERP_DESCRIPTION_CHARS}
          value={form.seo_description}
          onValueChange={(seo_description) => set({ seo_description })}
          error={problem("seo_description")}
        />
        <Textarea
          label={X.descriptionBn}
          {...BN}
          counter={charCount}
          softLimit={SERP_DESCRIPTION_CHARS}
          value={form.seo_description_bn}
          onValueChange={(seo_description_bn) => set({ seo_description_bn })}
          error={problem("seo_description_bn")}
        />
      </Two>
      <TextField
        label={X.image}
        helper={X.imageHelp}
        value={form.og_image}
        onValueChange={(og_image) => set({ og_image })}
        error={problem("og_image")}
      />
    </>
  );
}

function Menus({ form, set, problem, canEdit }: Draft) {
  const X = T.menus;
  return (
    <>
      <div className="flex flex-col gap-1">
        <Toggle
          label={X.featured}
          checked={form.featured}
          disabled={!canEdit}
          onChange={(e) => set({ featured: e.target.checked })}
        />
        <p className="text-caption text-fg-muted">{X.featuredHelp}</p>
      </div>
      <IconSelect value={form.icon} disabled={!canEdit} onChange={(icon) => set({ icon })} />
      <Two>
        <TextField
          label={X.group}
          helper={X.groupHelp}
          counter={charCount}
          maxLength={L.menu_group}
          value={form.menu_group.en}
          onValueChange={(en) => set({ menu_group: { ...form.menu_group, en } })}
          error={problem("menu_group.en")}
        />
        <TextField
          label={X.groupBn}
          helper={X.groupBnHelp}
          {...BN}
          counter={charCount}
          maxLength={L.menu_group}
          value={form.menu_group.bn}
          onValueChange={(bn) => set({ menu_group: { ...form.menu_group, bn } })}
          error={problem("menu_group.bn")}
        />
        <TextField
          label={X.note}
          helper={X.noteHelp}
          counter={charCount}
          maxLength={L.note}
          value={form.note}
          onValueChange={(note) => set({ note })}
          error={problem("note")}
        />
        <TextField
          label={X.noteBn}
          {...BN}
          counter={charCount}
          maxLength={L.note}
          value={form.note_bn}
          onValueChange={(note_bn) => set({ note_bn })}
          error={problem("note_bn")}
        />
        <Textarea
          label={X.answer}
          helper={X.answerHelp}
          counter={charCount}
          maxLength={L.price_list_answer}
          value={form.price_list_answer}
          onValueChange={(price_list_answer) => set({ price_list_answer })}
          error={problem("price_list_answer")}
        />
        <Textarea
          label={X.answerBn}
          {...BN}
          counter={charCount}
          maxLength={L.price_list_answer}
          value={form.price_list_answer_bn}
          onValueChange={(price_list_answer_bn) => set({ price_list_answer_bn })}
          error={problem("price_list_answer_bn")}
        />
      </Two>
    </>
  );
}
