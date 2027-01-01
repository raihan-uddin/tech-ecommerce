"use client";

import { useSearchParams } from "next/navigation";
import { NEW_PRODUCT } from "../../lib/messages.ts";
import { SECTION } from "../../lib/product.ts";

const T = NEW_PRODUCT.nextSteps;
const CARD =
  "flex flex-col gap-3 rounded-tile border border-line-default bg-surface-card p-6 shadow-card";

/**
 * After "Add product" (issue 2318, `?new=1`): what is left before the product can be sold, each a
 * link to its card on this screen. Stock at a location is left out for now (owner, 31 Dec); the
 * specifications step comes with their card (#2316, `SECTION.specs`).
 */
export function NextSteps() {
  const isNew = useSearchParams().get("new") === "1";
  if (!isNew) return null;
  const steps = [
    { href: `#${SECTION.photos}`, label: T.photos },
    { href: `#${SECTION.status}`, label: T.publish, help: T.publishHelp },
  ];
  return (
    <section aria-labelledby="next-steps" className={CARD}>
      <h2 id="next-steps" className="text-h3 text-fg-primary">
        {T.title}
      </h2>
      <p className="text-body text-fg-secondary">{T.intro}</p>
      <ol className="flex list-decimal flex-col gap-2 pl-5 text-body text-fg-primary">
        {steps.map((step) => (
          <li key={step.href}>
            <a href={step.href} className="font-medium text-brand-primary-text underline">
              {step.label}
            </a>
            {step.help ? <p className="text-caption text-fg-muted">{step.help}</p> : null}
          </li>
        ))}
      </ol>
    </section>
  );
}
