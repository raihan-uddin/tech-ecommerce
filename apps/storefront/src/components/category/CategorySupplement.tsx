import { IconMinus, IconPlus } from "@technova/ui/icons";
import { ReadMore } from "./ReadMore.tsx";

// Below the category grid (T-02 198:2081 SEO text, 198:2085 price table, 198:2109 FAQ).
// Each block is omitted when the catalogue has nothing for it. Copy is plain text.

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/** The FAQ rows as closed disclosures: every answer is in the HTML. Also on the price list. */
export function FaqItems({ items }: { items: { question: string; answer: string }[] }) {
  return (
    <>
      {items.map((item, i) => (
        <details key={`${i}:${item.question}`} className="group border-t border-line-default">
          <summary
            className={`flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-6 py-4 [&::-webkit-details-marker]:hidden ${focus}`}
          >
            <span className="text-body font-semibold text-fg-primary group-open:text-brand-primary-text">
              {item.question}
            </span>
            <span aria-hidden className="relative size-5 shrink-0 text-fg-secondary">
              <IconPlus size={20} className="group-open:hidden" />
              <IconMinus size={20} className="hidden group-open:block" />
            </span>
          </summary>
          <p className="px-6 pb-4 text-body text-fg-secondary">{item.answer}</p>
        </details>
      ))}
    </>
  );
}

export function CategorySupplement({
  bottom,
  prices,
  faqs,
}: {
  bottom: { heading: string; body: string; more: string; less: string } | null;
  prices: {
    heading: string;
    rows: { path: string; href: string; title: string; priceLabel: string; priceUnit?: string }[];
    viewAll: { href: string; label: string } | null;
  } | null;
  faqs: { heading: string; items: { question: string; answer: string }[] } | null;
}) {
  return (
    <>
      {bottom ? (
        <section
          aria-labelledby="category-bottom-heading"
          data-testid="category-bottom"
          className="flex flex-col gap-2.5 rounded-card border border-line-default bg-surface-card p-6"
        >
          <h2 id="category-bottom-heading" className="text-h3 text-fg-primary">
            {bottom.heading}
          </h2>
          <ReadMore
            text={bottom.body}
            more={bottom.more}
            less={bottom.less}
            testId="category-bottom-text"
            lines={2}
            stacked
          />
        </section>
      ) : null}
      {prices ? (
        <section
          id="category-prices"
          aria-labelledby="category-prices-heading"
          data-testid="category-prices"
          className="scroll-mt-6 rounded-card border border-line-default bg-surface-card"
        >
          <h2 id="category-prices-heading" className="px-6 py-4 text-h3 text-fg-primary">
            {prices.heading}
          </h2>
          <ul>
            {prices.rows.map((row) => (
              <li key={row.path} className="border-t border-line-default">
                <a
                  href={row.href}
                  className={`flex min-h-12 items-center justify-between gap-3 px-6 py-2 ${focus}`}
                >
                  <span className="min-w-0 text-body text-fg-primary">{row.title}</span>
                  <span className="shrink-0 text-body-lg font-semibold text-fg-primary">
                    {row.priceLabel}
                    {row.priceUnit ? (
                      <span className="text-caption font-normal text-fg-secondary">
                        {" "}
                        {row.priceUnit}
                      </span>
                    ) : null}
                  </span>
                </a>
              </li>
            ))}
          </ul>
          {prices.viewAll ? (
            <a
              href={prices.viewAll.href}
              className={`flex min-h-11 items-center border-t border-line-default px-6 text-body font-medium text-brand-primary-text ${focus}`}
            >
              {prices.viewAll.label}
            </a>
          ) : null}
        </section>
      ) : null}
      {faqs ? (
        <section
          aria-labelledby="category-faq-heading"
          data-testid="category-faq"
          className="rounded-card border border-line-default bg-surface-card"
        >
          <h2 id="category-faq-heading" className="px-6 py-4 text-h3 text-fg-primary">
            {faqs.heading}
          </h2>
          <FaqItems items={faqs.items} />
        </section>
      ) : null}
    </>
  );
}
