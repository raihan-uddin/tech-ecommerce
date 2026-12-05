import { cx } from "@technova/ui";
import { IconMinus, IconPlus } from "@technova/ui/icons";

// FAQ accordion (252:57470). One white card per group, rows split by a 1px line.
// Native <details>/<summary> so it works without JavaScript and the answers stay in the HTML.

export interface FaqListGroup {
  title: string;
  items: { question: string; answerHtml: string }[];
}

const summary = cx(
  "flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-5 py-4",
  "[&::-webkit-details-marker]:hidden",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
);

const answer = cx(
  "flex flex-col gap-3 px-5 pb-4 text-body text-fg-secondary",
  "[&_a]:rounded-xs [&_a]:text-brand-primary-text [&_a]:underline",
  "[&_ol]:list-decimal [&_ol]:ps-5 [&_ul]:list-disc [&_ul]:ps-5 [&_li+li]:mt-1",
  "[&_strong]:font-semibold [&_strong]:text-fg-primary",
);

function Rows({ items }: { items: FaqListGroup["items"] }) {
  return (
    <div className="overflow-hidden rounded-card border border-line-default bg-surface-card">
      {items.map((item) => (
        <details key={item.question} className="group border-b border-line-default last:border-b-0">
          <summary className={summary}>
            <span className="text-body font-semibold text-fg-primary group-open:text-brand-primary-text">
              {item.question}
            </span>
            <span aria-hidden className="relative size-5 shrink-0 text-fg-secondary">
              <IconPlus size={20} className="group-open:hidden" />
              <IconMinus size={20} className="hidden group-open:block" />
            </span>
          </summary>
          <div className={answer} dangerouslySetInnerHTML={{ __html: item.answerHtml }} />
        </details>
      ))}
    </div>
  );
}

export function FaqList({ groups, flat = false }: { groups: FaqListGroup[]; flat?: boolean }) {
  const items = groups.flatMap((g) => g.items);
  if (flat) return <Rows items={items} />;
  return (
    <div className="flex flex-col gap-8">
      {groups.map((g, gi) => (
        <section
          key={`${gi}-${g.title}`}
          aria-labelledby={g.title ? `faq-topic-${gi}` : undefined}
          className="flex flex-col gap-3"
        >
          {g.title ? (
            <h2 id={`faq-topic-${gi}`} className="text-h2 text-fg-primary">
              {g.title}
            </h2>
          ) : null}
          <Rows items={g.items} />
        </section>
      ))}
    </div>
  );
}
