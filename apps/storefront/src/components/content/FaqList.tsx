import { cx } from "@technova/ui";
import { IconChevronDown } from "@technova/ui/icons";

// FAQ accordion (#527). Native <details>/<summary>: a button for keyboard and screen readers
// that reports expanded/collapsed itself, works without JavaScript, and keeps every answer in
// the HTML (Google needs the FAQPage answers visible on the page). Rendered inside the content
// card, whose prose styles cover the answer HTML.

export interface FaqListGroup {
  title: string;
  items: { question: string; answerHtml: string }[];
}

export function FaqList({ groups }: { groups: FaqListGroup[] }) {
  return (
    <div className="flex flex-col gap-8">
      {groups.map((g, gi) => (
        <section
          key={`${gi}-${g.title}`}
          aria-labelledby={g.title ? `faq-topic-${gi}` : undefined}
          className="flex flex-col gap-3"
        >
          {g.title ? <h2 id={`faq-topic-${gi}`}>{g.title}</h2> : null}
          <div className="flex flex-col gap-2">
            {g.items.map((item) => (
              <details
                key={item.question}
                className="group rounded-card border border-line-default bg-surface-page"
              >
                <summary
                  className={cx(
                    "flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-card px-4 py-3 text-body-lg font-semibold text-fg-primary",
                    "[&::-webkit-details-marker]:hidden",
                    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                  )}
                >
                  <span>{item.question}</span>
                  <IconChevronDown
                    size={20}
                    className="text-fg-secondary transition-transform group-open:rotate-180"
                  />
                </summary>
                <div
                  className="flex flex-col gap-3 px-4 pb-4 text-body"
                  // Our own Markdown (repo); setting values are escaped when filled.
                  dangerouslySetInnerHTML={{ __html: item.answerHtml }}
                />
              </details>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
