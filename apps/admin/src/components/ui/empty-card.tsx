import { EmptyState } from "@technova/ui";
import type { ReactNode } from "react";
import { cardClass } from "./classes.ts";

/** An empty state in a B · Modern card: icon, title, one sentence, one action. */
export function EmptyCard({
  icon,
  title,
  description,
  action,
  headingLevel = 2,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  headingLevel?: 2 | 3;
}) {
  return (
    <div className={cardClass}>
      <EmptyState
        icon={icon}
        title={title}
        description={description}
        action={action}
        headingLevel={headingLevel}
        className="py-6"
      />
    </div>
  );
}
