import { Input, Label, Text, Textarea } from "@medusajs/ui";
import { useLang, type Text as Pair } from "../lib/i18n";
import { CONTENT_LIMITS, SEO_SHOWN, type SeoText } from "../lib/content";
import { Help } from "./notices";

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
}) {
  const { t } = useLang();
  const length = value.trim().length;
  const tone =
    max && length > max
      ? "text-ui-fg-error"
      : shown && length > shown
        ? "text-ui-tag-orange-text"
        : "";
  const props = {
    id,
    value,
    disabled,
    lang,
    placeholder,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? `${id}_error` : undefined,
  };
  return (
    <div className="flex flex-col gap-y-1">
      <div className="flex justify-between gap-x-2">
        <Label htmlFor={id}>{t(label)}</Label>
        {max && (
          <Text size="xsmall" className={tone || "text-ui-fg-muted"}>
            {length}/{shown ?? max}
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
  const title = { max: CONTENT_LIMITS.seo_title, shown: SEO_SHOWN.title };
  const description = {
    max: CONTENT_LIMITS.seo_description,
    shown: SEO_SHOWN.description,
    rows: 3,
  };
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
        bn="Google টাইটেলের প্রায় ৬০ অক্ষর এবং বিবরণের প্রায় ১৫৫ অক্ষর দেখায়। পেজটি Facebook বা WhatsApp-এ শেয়ার করলে শেয়ার করার ছবিটি দেখা যায়।"
      />
    </>
  );
}
