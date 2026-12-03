"use client";

import { Button, Checkbox, Modal } from "@technova/ui";
import { IconFilter } from "@technova/ui/icons";
import { useState } from "react";
import type { FacetGroup } from "../../lib/catalog/facet-groups.ts";

export interface FacetFiltersLabels {
  title: string;
  open: string;
  apply: string;
  showResults: string;
  close: string;
  /** "{label} ({n})" with {label} and {n} filled in per option. */
  count: string;
}

const optionLabel = (template: string, label: string, n: number) =>
  template.replace("{label}", label).replace("{n}", String(n));

/**
 * One GET form of checkbox groups (T-02 sidebar 198:1945, #156). It keeps the other listing
 * parameters as hidden fields and drops `page`, so a change starts at page 1. Without JS the
 * Apply button submits; with JS the desktop sidebar submits on change.
 */
function FilterForm({
  action,
  hidden,
  groups,
  labels,
  autoSubmit,
  submitLabel,
}: {
  action: string;
  hidden: readonly (readonly [string, string])[];
  groups: readonly FacetGroup[];
  labels: FacetFiltersLabels;
  autoSubmit: boolean;
  submitLabel: string;
}) {
  return (
    <form
      method="get"
      action={action}
      aria-label={labels.title}
      onChange={autoSubmit ? (e) => e.currentTarget.requestSubmit() : undefined}
      className="flex flex-col gap-5"
    >
      {hidden.map(([name, value], i) => (
        <input key={`${name}-${i}`} type="hidden" name={name} value={value} />
      ))}
      {groups.map((g) => (
        <fieldset key={g.param} className="flex flex-col gap-2">
          <legend className="mb-1 text-body font-semibold text-fg-primary">{g.label}</legend>
          {g.options.map((o) => (
            <Checkbox
              key={o.value}
              name={g.param}
              value={o.value}
              defaultChecked={o.checked}
              label={optionLabel(labels.count, o.label, o.count)}
            />
          ))}
        </fieldset>
      ))}
      {autoSubmit ? (
        <noscript>
          <Button type="submit" variant="secondary">
            {submitLabel}
          </Button>
        </noscript>
      ) : (
        <Button type="submit" block>
          {submitLabel}
        </Button>
      )}
    </form>
  );
}

/** Desktop sidebar (lg and up) and a phone/tablet bottom sheet with the same filters (#158). */
export function FacetFilters({
  action,
  hidden,
  groups,
  labels,
  appliedCount,
}: {
  action: string;
  hidden: readonly (readonly [string, string])[];
  groups: readonly FacetGroup[];
  labels: FacetFiltersLabels;
  appliedCount: number;
}) {
  const [open, setOpen] = useState(false);
  if (!groups.length) return null;
  const formProps = { action, hidden, groups, labels };
  return (
    <>
      <aside className="hidden rounded-card border border-line-default bg-surface-card p-4 lg:block">
        <h2 className="mb-3 text-body-lg font-semibold text-fg-primary">{labels.title}</h2>
        <FilterForm {...formProps} autoSubmit submitLabel={labels.apply} />
      </aside>
      <div className="lg:hidden">
        <Button
          variant="secondary"
          icon={<IconFilter size={18} />}
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        >
          {appliedCount ? `${labels.open} (${appliedCount})` : labels.open}
        </Button>
        <Modal
          open={open}
          onClose={() => setOpen(false)}
          title={labels.title}
          closeLabel={labels.close}
        >
          <FilterForm {...formProps} autoSubmit={false} submitLabel={labels.showResults} />
        </Modal>
      </div>
    </>
  );
}
