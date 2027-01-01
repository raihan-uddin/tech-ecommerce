"use client";

import { Button, Modal, Radio } from "@technova/ui";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { PRODUCT } from "../../lib/messages.ts";
import { gapsOf, OVERVIEW_Q_MAX, SECTION, statusOf, type Gap } from "../../lib/product.ts";
import { Card } from "./card.tsx";
import { useProduct } from "./context.ts";

const T = PRODUCT.status;
type Status = "published" | "draft";
type OverviewRow = { id: string } & Partial<Record<Gap, boolean>>;
/** What the dialog names: the gaps found, or null when they could not be checked. */
type Ask = { gaps: Gap[] | null } | null;

/**
 * Published or draft. Publishing a product the overview flags (no price, no category, stock not
 * counted: the server's own flags) asks first and names what is missing.
 */
export function StatusCard() {
  const { product, rights, save } = useProduct();
  const [saved, setSaved] = useState<Status>(statusOf(product.status));
  const [value, setValue] = useState<Status>(saved);
  const [ask, setAsk] = useState<Ask>(null);
  const mutation = useMutation({
    mutationFn: async (confirmed: boolean = false) => {
      if (value === "published" && saved !== "published" && !confirmed) {
        const gaps = await gapsFor(product.id, product.handle);
        // Not found is not "nothing missing": ask too.
        if (gaps === null || gaps.length) {
          setAsk({ gaps });
          return false;
        }
      }
      await save({ status: value });
      setSaved(value);
      return true;
    },
  });

  // Another write on this screen changed the status (a data check flag that also takes it off
  // the website, #2365): follow it while nothing is picked here. This card's own save sets the
  // product first and its `saved` next, and is left alone (`value` differs from `saved` then).
  const current = statusOf(product.status);
  if (current !== saved && value === saved && !mutation.isPending) {
    setSaved(current);
    setValue(current);
  }

  function pick(next: Status) {
    setValue(next);
    if (mutation.isSuccess || mutation.isError) mutation.reset();
  }

  return (
    <Card
      id={SECTION.status}
      title={T.title}
      save={{ ...mutation, saved: mutation.data === true }}
      onSave={rights.edit ? () => value !== saved && mutation.mutate(false) : undefined}
    >
      <fieldset className="flex flex-col gap-3">
        <legend className="sr-only">{T.title}</legend>
        {(["published", "draft"] as const).map((option) => (
          <div key={option} className="flex flex-col gap-0.5">
            <Radio
              name="status"
              value={option}
              checked={value === option}
              disabled={!rights.edit}
              onChange={() => pick(option)}
              label={option === "published" ? T.published : T.draft}
              aria-describedby={`status-${option}-help`}
            />
            <p id={`status-${option}-help`} className="pl-7 text-caption text-fg-muted">
              {option === "published" ? T.publishedHelp : T.draftHelp}
            </p>
          </div>
        ))}
      </fieldset>
      <Modal
        open={ask !== null}
        onClose={() => setAsk(null)}
        title={T.confirmTitle}
        closeLabel={PRODUCT.close}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => setAsk(null)}>
              {T.cancel}
            </Button>
            <Button
              onClick={() => {
                setAsk(null);
                mutation.mutate(true);
              }}
            >
              {T.confirm}
            </Button>
          </div>
        }
      >
        {ask?.gaps ? (
          <>
            <p className="text-body text-fg-primary">{T.confirmBody}</p>
            <ul className="mt-2 list-disc pl-5 text-body text-fg-primary">
              {ask.gaps.map((gap) => (
                <li key={gap}>{T.gaps[gap]}</li>
              ))}
            </ul>
          </>
        ) : (
          <p className="text-body text-fg-primary">{T.unknownGaps}</p>
        )}
      </Modal>
    </Card>
  );
}

/** The product's row of the products overview, found by its address. */
async function gapsFor(id: string, handle: string): Promise<Gap[] | null> {
  const q = encodeURIComponent(handle.slice(0, OVERVIEW_Q_MAX));
  const answer = await adminFetch<{ products: OverviewRow[] }>(
    `/admin/products-overview?q=${q}&limit=100`,
  );
  return gapsOf(answer.products.find((p) => p.id === id));
}
