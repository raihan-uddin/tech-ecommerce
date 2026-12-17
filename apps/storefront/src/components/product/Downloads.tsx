import { IconFileText } from "@technova/ui/icons";
import type { ProductDownload } from "../../lib/catalog/product-content.ts";

/** "820 KB", "1.4 MB"; "" when the size is not known. */
export function downloadSize(bytes: number | null): string {
  if (bytes === null || bytes <= 0) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * The product page's Downloads block (issue 808): the PDF datasheets, manuals and warranty cards
 * the shop attached to the product, each a link that opens in a new tab with its type and size.
 * Shown only when the product has at least one. Titles come already in the page's language.
 */
export function Downloads({
  items,
  labels,
}: {
  items: ProductDownload[];
  labels: { title: string; pdf: string; newTab: string };
}) {
  if (!items.length) return null;
  return (
    <section
      aria-labelledby="downloads-title"
      data-testid="downloads"
      className="flex flex-col gap-3"
    >
      <h3 id="downloads-title" className="text-h3 text-fg-primary">
        {labels.title}
      </h3>
      <ul className="flex flex-col gap-2">
        {items.map((d) => {
          const size = downloadSize(d.bytes);
          return (
            <li key={d.url}>
              <a
                href={d.url}
                target="_blank"
                rel="noopener noreferrer"
                className="tap-target flex items-center gap-3 rounded-card border border-line-default bg-surface-card px-4 py-3 text-body text-fg-primary hover:border-brand-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
              >
                <IconFileText size={20} className="shrink-0 text-brand-primary-text" />
                <span className="min-w-0 flex-1 font-medium">{d.title}</span>
                <span className="shrink-0 text-body-sm text-fg-secondary">
                  {labels.pdf}
                  {size ? ` · ${size}` : ""}
                </span>
                <span className="sr-only"> ({labels.newTab})</span>
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
