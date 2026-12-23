import { Text } from "@medusajs/ui";
import { SEO_LENGTHS, serpCut, serpUrl } from "../lib/content";
import { LengthCounter } from "./content-fields";
import { useLang } from "../lib/i18n";

/**
 * How a search result shows the page (A05 143:414, issue 304): the title, the link and the
 * description, cut about where Google cuts them (about 60 and 155 characters), with the length
 * of each. The real cut depends on letter widths; this is a guide, nothing is cut on save.
 */
export function SerpPreview({
  title,
  description,
  path,
  siteUrl,
  lang,
}: {
  title: string;
  description: string;
  /** The page's path on the shop, e.g. "/dahua-ipc" (or "/bn/dahua-ipc"). */
  path: string;
  /** The shop's public address; without one the link line is the path alone. */
  siteUrl?: string | null;
  lang: "en" | "bn";
}) {
  const { t } = useLang();
  return (
    <div
      data-testid={`serp-preview-${lang}`}
      lang={lang}
      className="rounded-lg border border-ui-border-base bg-ui-bg-subtle px-4 py-3"
    >
      <Text size="xsmall" className="text-ui-fg-muted">
        {t({ en: "Search result preview", bn: "সার্চ ফলাফলের নমুনা" })} ·{" "}
        {lang === "bn" ? "বাংলা" : "English"}
      </Text>
      <Text size="xsmall" className="truncate text-ui-fg-subtle">
        {serpUrl(siteUrl, path)}
      </Text>
      <Text weight="plus" className="text-ui-fg-interactive">
        {serpCut(title, SEO_LENGTHS.title.shown)}
      </Text>
      <Text size="small" className="text-ui-fg-subtle">
        {serpCut(description, SEO_LENGTHS.description.shown)}
      </Text>
      <Text size="xsmall" className="mt-1 flex gap-x-3">
        <LengthCounter
          value={title}
          {...SEO_LENGTHS.title}
          label={t({ en: "Title", bn: "টাইটেল" })}
        />
        <LengthCounter
          value={description}
          {...SEO_LENGTHS.description}
          label={t({ en: "Description", bn: "বিবরণ" })}
        />
      </Text>
    </div>
  );
}
