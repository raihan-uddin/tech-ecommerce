import { Button, Input, Label, Text, Textarea } from "@medusajs/ui";
import { useEffect, useState } from "react";
import { useLang, type Text as Pair } from "../lib/i18n";
import {
  blankFaq,
  CONTENT_LIMITS,
  emptyFaq,
  lengthCheck,
  lengthNote,
  SEO_LENGTHS,
  type LengthTone,
  type Faq,
  type Pair as LangPair,
  type SeoText,
} from "../lib/content";
import { safetyNote } from "../lib/safety";
import { Help } from "./notices";

const TONE_CLASS: Record<LengthTone, string> = {
  ok: "text-ui-fg-muted",
  warn: "text-ui-tag-orange-text",
  error: "text-ui-fg-error",
};

/**
 * "12/60": how long a text is against its limits, coloured by the one rule (`lengthCheck`, which
 * is an error exactly when the save refuses the text), with a few words of why when it is refused
 * for a reason the number does not show. The field counters and the search result preview both
 * draw this.
 */
export function LengthCounter({
  value,
  shown,
  max,
  label,
}: {
  value: string;
  /** Recommended length: a warning above it. */
  shown?: number;
  /** Hard limit: an error above it. */
  max?: number;
  label?: string;
}) {
  const { t } = useLang();
  const check = lengthCheck(value.trim(), { shown, max });
  const note = lengthNote(check, { shown, max });
  return (
    <span className={TONE_CLASS[check.tone]}>
      <span data-tone={check.tone}>
        {label ? `${label} ` : ""}
        {check.count}/{shown ?? max}
      </span>
      {note && <span data-length-note> · {t(note)}</span>}
    </span>
  );
}

/**
 * The warning under a text that makes a safety promise (issue 1881). It follows the text once
 * typing stops, and its place is always on the page, so a screen reader says it politely and once.
 * Empty, it is out of the flow and takes no room.
 */
export function SafetyNote({ id, text, core }: { id: string; text: string; core?: boolean }) {
  const { t, lang } = useLang();
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), 500);
    return () => clearTimeout(timer);
  }, [text]);
  const note = safetyNote(settled, core);
  return (
    <div id={id} aria-live="polite" className={note ? undefined : "absolute"}>
      {note && (
        <Text size="xsmall" lang={lang} className="text-ui-tag-orange-text">
          {t(note)}
        </Text>
      )}
    </div>
  );
}

/** One labelled text box with a character counter and the server's refusal, if any. */
export function TextField({
  id,
  label,
  value,
  onChange,
  max,
  shown,
  rows,
  disabled,
  error,
  lang,
  placeholder,
  type,
  maxDate,
}: {
  id: string;
  label: Pair;
  value: string;
  onChange: (value: string) => void;
  /** Hard limit: the server refuses more. Without one there is no counter. */
  max?: number;
  /** Softer mark (what a search result shows); the counter warns past it. */
  shown?: number;
  /** A number makes it a multi-line box. */
  rows?: number;
  disabled?: boolean;
  error?: Pair;
  /** The language typed in this box (Bangla boxes use the Bangla font). */
  lang?: "en" | "bn";
  placeholder?: string;
  /** "date" for a date picker (with `maxDate`, the latest day it offers). */
  type?: "date";
  maxDate?: string;
}) {
  const { t } = useLang();
  const props = {
    id,
    value,
    disabled,
    lang,
    placeholder,
    type,
    max: maxDate,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? `${id}_error ${id}_safety` : `${id}_safety`,
  };
  return (
    <div className="flex flex-col gap-y-1">
      <div className="flex justify-between gap-x-2">
        <Label htmlFor={id}>{t(label)}</Label>
        {max && (
          <Text size="xsmall" data-testid={`${id}_count`}>
            <LengthCounter value={value} shown={shown} max={max} />
          </Text>
        )}
      </div>
      {rows ? (
        <Textarea {...props} rows={rows} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <Input {...props} onChange={(e) => onChange(e.target.value)} />
      )}
      {error && (
        <Text id={`${id}_error`} size="xsmall" className="text-ui-fg-error">
          {t(error)}
        </Text>
      )}
      <SafetyNote id={`${id}_safety`} text={value} />
    </div>
  );
}

/** Search title, description (English and Bangla) and the sharing image: product and category. */
export function SeoFields({
  idPrefix,
  form,
  onChange,
  errors,
  disabled,
}: {
  idPrefix: string;
  form: SeoText;
  onChange: (patch: Partial<SeoText>) => void;
  errors: Record<string, Pair>;
  disabled?: boolean;
}) {
  const field = (
    key: keyof SeoText,
    label: Pair,
    extra: { shown?: number; rows?: number; lang?: "en" | "bn"; max: number; placeholder?: string },
  ) => (
    <TextField
      id={`${idPrefix}_${key}`}
      label={label}
      value={form[key]}
      onChange={(value) => onChange({ [key]: value })}
      error={errors[key]}
      disabled={disabled}
      {...extra}
    />
  );
  const title = SEO_LENGTHS.title;
  const description = { ...SEO_LENGTHS.description, rows: 3 };
  return (
    <>
      {field("seo_title", { en: "Search title (English)", bn: "সার্চ টাইটেল (ইংরেজি)" }, title)}
      {field(
        "seo_title_bn",
        { en: "Search title (Bangla)", bn: "সার্চ টাইটেল (বাংলা)" },
        { ...title, lang: "bn" },
      )}
      {field(
        "seo_description",
        { en: "Search description (English)", bn: "সার্চ বিবরণ (ইংরেজি)" },
        description,
      )}
      {field(
        "seo_description_bn",
        { en: "Search description (Bangla)", bn: "সার্চ বিবরণ (বাংলা)" },
        { ...description, lang: "bn" },
      )}
      {field(
        "og_image",
        { en: "Sharing image link", bn: "শেয়ার করার ছবির লিংক" },
        { max: CONTENT_LIMITS.url, placeholder: "https://" },
      )}
      <Help
        en="Google shows about 60 characters of a title and 155 of a description. The sharing image appears when the page is shared on Facebook or WhatsApp."
        bn="Google টাইটেলের প্রায় 60 অক্ষর এবং বিবরণের প্রায় 155 অক্ষর দেখায়। পেজটি Facebook বা WhatsApp-এ শেয়ার করলে শেয়ার করার ছবিটি দেখা যায়।"
      />
    </>
  );
}

const LANGS = [
  { lang: "en", name: { en: "English", bn: "ইংরেজি" } },
  { lang: "bn", name: { en: "Bangla", bn: "বাংলা" } },
] as const;

/** The heading and text under the products, in each language: category and brand pages. */
export function BottomTextFields({
  idPrefix,
  heading,
  text,
  onChange,
  errors,
  disabled,
}: {
  idPrefix: string;
  heading: LangPair;
  text: LangPair;
  onChange: (patch: { bottom_heading?: LangPair; bottom_text?: LangPair }) => void;
  errors: Record<string, Pair>;
  disabled?: boolean;
}) {
  return (
    <>
      {LANGS.map(({ lang, name }) => (
        <div key={lang} className="flex flex-col gap-y-3">
          <TextField
            id={`${idPrefix}_bottom_heading_${lang}`}
            label={{ en: `Heading (${name.en})`, bn: `শিরোনাম (${name.bn})` }}
            value={heading[lang]}
            max={CONTENT_LIMITS.bottom_heading}
            lang={lang}
            disabled={disabled}
            error={errors[`bottom_heading.${lang}`]}
            onChange={(v) => onChange({ bottom_heading: { ...heading, [lang]: v } })}
          />
          <TextField
            id={`${idPrefix}_bottom_text_${lang}`}
            label={{ en: `Text (${name.en})`, bn: `লেখা (${name.bn})` }}
            value={text[lang]}
            max={CONTENT_LIMITS.bottom_text}
            rows={5}
            lang={lang}
            disabled={disabled}
            error={errors[`bottom_text.${lang}`]}
            onChange={(v) => onChange({ bottom_text: { ...text, [lang]: v } })}
          />
        </div>
      ))}
    </>
  );
}

/** Question and answer rows in both languages, with add and remove: category and brand pages. */
export function FaqFields({
  idPrefix,
  faqs,
  onChange,
  errors,
  disabled,
}: {
  idPrefix: string;
  faqs: Faq[];
  onChange: (faqs: Faq[]) => void;
  errors: Record<string, Pair>;
  disabled?: boolean;
}) {
  const { t } = useLang();
  const setFaq = (i: number, part: "q" | "a", lang: keyof LangPair, value: string) =>
    onChange(faqs.map((f, n) => (n === i ? { ...f, [part]: { ...f[part], [lang]: value } } : f)));
  // Errors are keyed by the row's place among the rows that are sent (blank rows are left out).
  const sentIndex = (i: number) => faqs.slice(0, i).filter((f) => !blankFaq(f)).length;
  return (
    <>
      {faqs.map((faq, i) => (
        <fieldset key={i} className="flex flex-col gap-y-3 rounded-md border p-3">
          <legend className="px-1">
            <Text as="span" size="small" weight="plus">
              {t({ en: `Question ${i + 1}`, bn: `প্রশ্ন ${i + 1}` })}
            </Text>
          </legend>
          {LANGS.map(({ lang, name }) => (
            <div key={lang} className="flex flex-col gap-y-3">
              <TextField
                id={`${idPrefix}_faq_${i}_q_${lang}`}
                label={{ en: `Question (${name.en})`, bn: `প্রশ্ন (${name.bn})` }}
                value={faq.q[lang]}
                max={CONTENT_LIMITS.faq_question}
                lang={lang}
                disabled={disabled}
                error={errors[`faqs.${sentIndex(i)}.q.${lang}`]}
                onChange={(v) => setFaq(i, "q", lang, v)}
              />
              <TextField
                id={`${idPrefix}_faq_${i}_a_${lang}`}
                label={{ en: `Answer (${name.en})`, bn: `উত্তর (${name.bn})` }}
                value={faq.a[lang]}
                max={CONTENT_LIMITS.faq_answer}
                rows={3}
                lang={lang}
                disabled={disabled}
                error={errors[`faqs.${sentIndex(i)}.a.${lang}`]}
                onChange={(v) => setFaq(i, "a", lang, v)}
              />
            </div>
          ))}
          {!disabled && (
            <div className="flex justify-end">
              <Button
                size="small"
                variant="transparent"
                onClick={() => onChange(faqs.filter((_, n) => n !== i))}
              >
                {t({ en: `Remove question ${i + 1}`, bn: `প্রশ্ন ${i + 1} মুছুন` })}
              </Button>
            </div>
          )}
        </fieldset>
      ))}
      {!disabled && faqs.length < CONTENT_LIMITS.faqs && (
        <div>
          <Button size="small" variant="secondary" onClick={() => onChange([...faqs, emptyFaq()])}>
            {t({ en: "Add a question", bn: "প্রশ্ন যোগ করুন" })}
          </Button>
        </div>
      )}
    </>
  );
}
