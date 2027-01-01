import { NOT_FOUND } from "../../lib/messages.ts";
import { EmptyCard, PageHeader, pillClass } from "../../components/ui/index.ts";

export const metadata = { title: NOT_FOUND.title };

/** An address with no page, inside the shell: the rail, ⌘K and a way back stay (issue 384). */
export default function NotFound() {
  return (
    <main className="flex flex-col gap-4">
      <PageHeader title={NOT_FOUND.title} />
      <EmptyCard
        title={NOT_FOUND.heading}
        description={NOT_FOUND.body}
        action={
          <div className="flex flex-wrap gap-2.5">
            <a href="/" className={pillClass("primary")}>
              {NOT_FOUND.home}
            </a>
            <a href="/catalogue" className={pillClass("secondary")}>
              {NOT_FOUND.products}
            </a>
          </div>
        }
      />
    </main>
  );
}
