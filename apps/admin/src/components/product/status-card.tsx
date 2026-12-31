"use client";

import { Button, Modal, Radio } from "@technova/ui";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { PRODUCT } from "../../lib/messages.ts";
import { gapsOf, type Gap } from "../../lib/product.ts";
import { Card } from "./card.tsx";
import { useProduct } from "./context.ts";

const T = PRODUCT.status;
type Status = "published" | "draft";
type OverviewRow = { id: string } & Partial<Record<Gap, boolean>>;

/**
 * Published or draft. Publishing a product the overview flags (no price, no category, stock not
 * counted: the server's own flags) asks first and names what is missing.
 */
export function StatusCard() {
  const { product, rights, save } = useProduct();
  const [saved, setSaved] = useState(product.status);
  const [value, setValue] = useState(product.status);
  const [missing, setMissing] = useState<Gap[]>([]);
  const mutation = useMutation({
    mutationFn: async (confirmed: boolean = false) => {
      if (value === "published" && saved !== "published" && !confirmed) {
        const gaps = await gapsFor(product.id, product.handle);
        if (gaps.length) {
          setMissing(gaps);
          return false;
        }
      }
      await save({ status: value });
      setSaved(value);
      return true;
    },
  });

  function pick(next: Status) {
    setValue(next);
    if (mutation.isSuccess || mutation.isError) mutation.reset();
  }

  return (
    <Card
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
        open={missing.length > 0}
        onClose={() => setMissing([])}
        title={T.confirmTitle}
        closeLabel={PRODUCT.close}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => setMissing([])}>
              {T.cancel}
            </Button>
            <Button
              onClick={() => {
                setMissing([]);
                mutation.mutate(true);
              }}
            >
              {T.confirm}
            </Button>
          </div>
        }
      >
        <p className="text-body text-fg-primary">{T.confirmBody}</p>
        <ul className="mt-2 list-disc pl-5 text-body text-fg-primary">
          {missing.map((gap) => (
            <li key={gap}>{T.gaps[gap]}</li>
          ))}
        </ul>
      </Modal>
    </Card>
  );
}

/** The product's row of the products overview, found by its address. */
async function gapsFor(id: string, handle: string): Promise<Gap[]> {
  const answer = await adminFetch<{ products: OverviewRow[] }>(
    `/admin/products-overview?q=${encodeURIComponent(handle)}&limit=100`,
  );
  return gapsOf(answer.products.find((p) => p.id === id));
}
