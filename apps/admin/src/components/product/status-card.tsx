"use client";

import { Button, cx, Modal } from "@technova/ui";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useState } from "react";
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
  // the website, #2365): follow it. A pick made here stays picked, unless it is what the product
  // now has. This card's own save moves `saved` itself first, so it is not taken for another's.
  const current = statusOf(product.status);
  const [seen, setSeen] = useState<Status>(current);
  const [synced, setSynced] = useState(0);
  if (current !== seen && !mutation.isPending) {
    setSeen(current);
    if (current !== saved) {
      setSaved(current);
      if (value === saved) setValue(current);
      setSynced((n) => n + 1);
    }
  }
  // "Saved" was about this card's last save, which another write has since replaced.
  const { reset } = mutation;
  useEffect(() => {
    if (synced) reset();
  }, [synced, reset]);

  function pick(next: Status) {
    setValue(next);
    if (mutation.isSuccess || mutation.isError) mutation.reset();
  }

  return (
    <Card
      id={SECTION.status}
      title={T.title}
      save={{ ...mutation, saved: mutation.data === true }}
      dirty={value !== saved}
      onSave={rights.edit ? () => value !== saved && mutation.mutate(false) : undefined}
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="sr-only">{T.title}</legend>
        {/* A segmented control over real radios: arrows move between them, as with any group. */}
        <div className="grid grid-cols-2 gap-1 rounded-full bg-surface-tile p-1">
          {(["published", "draft"] as const).map((option) => (
            <label
              key={option}
              className={cx(
                "relative flex min-h-9 items-center justify-center gap-1.5 rounded-full px-3 text-body-sm font-semibold transition-colors",
                "has-focus-visible:outline-2 has-focus-visible:outline-offset-1 has-focus-visible:outline-focus-ring",
                value === option
                  ? "bg-surface-card text-fg-primary shadow-card"
                  : "text-fg-secondary hover:text-fg-primary",
                rights.edit ? "cursor-pointer" : "cursor-not-allowed opacity-70",
              )}
            >
              <input
                type="radio"
                name="status"
                value={option}
                checked={value === option}
                disabled={!rights.edit}
                onChange={() => pick(option)}
                aria-describedby="status-help"
                className="absolute inset-0 cursor-[inherit] appearance-none rounded-full opacity-0"
              />
              <span
                aria-hidden
                className={cx(
                  "size-2 rounded-full",
                  option === "published" ? "bg-status-success" : "bg-fg-muted",
                )}
              />
              {option === "published" ? T.published : T.draft}
            </label>
          ))}
        </div>
        <p id="status-help" className="text-caption text-fg-muted">
          {value === "published" ? T.publishedHelp : T.draftHelp}
        </p>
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
