"use client";

import { Button, Input, Modal, Toggle } from "@technova/ui";
import { validGtin } from "@technova/clients/content-rules";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { PRODUCT, SEO_ADVANCED } from "../../lib/messages.ts";
import type { Product } from "../../lib/product.ts";
import { useSettled } from "../../lib/use-settled.ts";
import {
  advancedChanges,
  advancedErrors,
  advancedOf,
  afterSave,
  canonicalCheckPath,
  canonicalSearch,
  canonicalToCheck,
  seoPath,
  type Advanced,
  type CanonicalProblem,
} from "../../lib/seo.ts";
import { Card } from "./card.tsx";
import { useProduct } from "./context.ts";
import { useLeaveWarning } from "./use-leave-warning.ts";

const T = SEO_ADVANCED;
type Row = { id: string; title?: string; handle?: string };

/**
 * Advanced SEO (issue 2363, A05 143:414 "Advanced"): Show in Google (Hide from Google asks
 * first), the canonical page with a live check and product type-ahead, the Google and Meta feed
 * switch, and the GTIN. The SEO route checks and saves the first three keys; Hide from Google is
 * the product's `seo_noindex` flag on the product route, which asks for `content.publish` too.
 */
export function AdvancedSeoCard() {
  const { product, rights, send, save } = useProduct();
  const qc = useQueryClient();
  const [saved, setSaved] = useState<Advanced>(() => advancedOf(product.metadata));
  const [form, setForm] = useState<Advanced>(saved);
  const [confirming, setConfirming] = useState(false);
  const changes = advancedChanges(saved, form);
  const dirty = Object.keys(changes.seo).length > 0 || changes.noindex !== null;
  const errors = advancedErrors(changes.seo);
  const fields = {
    canonical_url: useRef<HTMLInputElement>(null),
    gtin: useRef<HTMLInputElement>(null),
  };
  useLeaveWarning(dirty);

  const mutation = useMutation({
    mutationFn: async (sent: typeof changes) => {
      // Each write reads the product again: the saved values are what the server stored (it
      // keeps a link of this shop as its path and drops GTIN spaces and dashes). A field typed in
      // while the save ran keeps the typing.
      const keep = (part: Partial<Advanced>) => {
        const fresh = qc.getQueryData<{ product: Product }>(["product", product.id])?.product;
        const stored = advancedOf(fresh?.metadata);
        setSaved((s) => ({ ...s, ...afterSave(s, part, stored).saved }));
        setForm((f) => afterSave(f, part, stored).form);
      };
      if (Object.keys(sent.seo).length) {
        await send(seoPath(product.id), sent.seo);
        keep(sent.seo);
      }
      if (sent.noindex !== null) {
        await save({ metadata: { seo_noindex: sent.noindex } });
        keep({ noindex: sent.noindex });
      }
    },
  });

  function change<K extends keyof Advanced>(key: K, value: Advanced[K]) {
    setForm((f) => ({ ...f, [key]: value }));
    if (mutation.isSuccess) mutation.reset();
  }

  function onSave() {
    const first = (["canonical_url", "gtin"] as const).find((k) => errors[k]);
    if (first) {
      fields[first].current?.focus();
      return;
    }
    if (dirty) mutation.mutate(changes);
  }

  const canEdit = rights.text;
  const canNoindex = rights.noindex;

  // The canonical check, a moment after typing stops (the old widget's 500 ms).
  const typed = useSettled(form.canonical_url, 500);
  const checkPath = canonicalToCheck(typed, product.handle);
  const check = useQuery({
    queryKey: ["canonical-check", checkPath, product.handle],
    queryFn: () =>
      adminFetch<{ problem: CanonicalProblem | null }>(
        canonicalCheckPath(checkPath!, product.handle),
      ),
    enabled: checkPath !== null && !errors.canonical_url,
    retry: false,
  });
  const settled = typed === form.canonical_url;
  const problem = settled && checkPath ? check.data?.problem : null;

  // Type-ahead: products whose name or address matches what is typed.
  const q = canEdit ? canonicalSearch(typed) : "";
  const found = useQuery({
    queryKey: ["canonical-search", q],
    queryFn: () =>
      adminFetch<{ products: Row[] }>(
        `/admin/products-overview?tab=all&limit=8&q=${encodeURIComponent(q)}`,
      ),
    enabled: q !== "",
    retry: false,
  });
  const options = (found.data?.products ?? []).filter(
    (p): p is Row & { handle: string } => !!p.handle && p.handle !== product.handle,
  );
  const listId = useId();

  const gtinTyped = form.gtin.trim();
  const canonicalHelp =
    problem && !errors.canonical_url
      ? undefined
      : checkPath && settled && check.isFetching
        ? T.checking
        : checkPath && settled && check.isSuccess && !check.data.problem
          ? T.canonicalOk
          : T.canonicalHelp;

  return (
    <Card
      id="seo-advanced"
      title={T.title}
      save={{ ...mutation, saved: mutation.isSuccess }}
      onSave={canEdit && (dirty || mutation.isPending) ? onSave : undefined}
    >
      <Switch
        label={T.index}
        help={canNoindex ? T.indexHelp : `${T.indexHelp} ${T.indexNoRight}`}
        checked={!form.noindex}
        disabled={!canEdit || !canNoindex}
        onChange={(shown) => (shown ? change("noindex", false) : setConfirming(true))}
      />
      <div className="flex flex-col gap-1.5">
        <Input
          ref={fields.canonical_url}
          label={T.canonical}
          value={form.canonical_url}
          disabled={!canEdit}
          placeholder={T.canonicalPlaceholder}
          list={listId}
          autoComplete="off"
          onChange={(e) => change("canonical_url", e.target.value)}
          helper={canonicalHelp}
          error={errors.canonical_url ? T.problems[errors.canonical_url] : undefined}
        />
        <datalist id={listId}>
          {options.map((p) => (
            <option key={p.id} value={`/${p.handle}`}>
              {p.title}
            </option>
          ))}
        </datalist>
        {problem ? (
          <p role="alert" className="text-caption text-status-warning-text">
            {T.warnings[problem]} {T.fallback}
          </p>
        ) : null}
      </div>
      <Switch
        label={T.feed}
        help={T.feedHelp}
        checked={form.merchant_feed}
        disabled={!canEdit}
        onChange={(on) => change("merchant_feed", on)}
      />
      <div className="grid gap-4 md:grid-cols-2">
        <Input
          ref={fields.gtin}
          label={T.gtin}
          value={form.gtin}
          disabled={!canEdit}
          inputMode="numeric"
          placeholder="EAN / UPC"
          onChange={(e) => change("gtin", e.target.value)}
          helper={gtinTyped && validGtin(gtinTyped) ? T.gtinOk : T.gtinHelp}
          error={errors.gtin ? T.problems[errors.gtin] : undefined}
        />
        <div className="flex flex-col gap-1.5">
          <p className="text-body font-medium text-fg-primary">{T.mpn}</p>
          <p className="text-body-sm text-fg-secondary">
            {T.mpnHelp(typeof product.metadata?.mpn === "string" ? product.metadata.mpn : "")}
          </p>
        </div>
      </div>
      {dirty && (errors.canonical_url || errors.gtin) ? (
        <p className="text-body-sm text-status-danger-text">{T.fixFirst}</p>
      ) : null}
      {!dirty && mutation.isSuccess ? (
        <p role="status" className="text-body-sm text-status-success-text">
          {PRODUCT.saved}
        </p>
      ) : null}
      {confirming ? (
        <Modal
          open
          onClose={() => setConfirming(false)}
          title={T.confirm.title}
          closeLabel={PRODUCT.close}
          footer={
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" onClick={() => setConfirming(false)}>
                {T.confirm.cancel}
              </Button>
              <Button
                onClick={() => {
                  change("noindex", true);
                  setConfirming(false);
                }}
              >
                {T.confirm.hide}
              </Button>
            </div>
          }
        >
          <p className="text-body text-fg-secondary">{T.confirm.body}</p>
        </Modal>
      ) : null}
    </Card>
  );
}

function Switch({
  label,
  help,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  help: string;
  checked: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
}) {
  const helpId = useId();
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="text-body font-medium text-fg-primary" aria-hidden="true">
          {label}
        </p>
        <p id={helpId} className="text-caption text-fg-muted">
          {help}
        </p>
      </div>
      <Toggle
        label={<span className="sr-only">{label}</span>}
        checked={checked}
        disabled={disabled}
        aria-describedby={helpId}
        className="shrink-0"
        onChange={(e) => onChange(e.target.checked)}
      />
    </div>
  );
}
