"use client";

import { ButtonLink } from "@technova/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { PRODUCT } from "../../lib/messages.ts";
import {
  livePageHref,
  oldAdminHref,
  productPath,
  skusOf,
  statusOf,
  withExpected,
  type Product,
} from "../../lib/product.ts";
import { EmptyState, ErrorState, LoadingState } from "../screen-state.tsx";
import { ActivityCard } from "./activity-card.tsx";
import { BanglaCard } from "./bangla-card.tsx";
import { BasicsCard } from "./basics-card.tsx";
import { BrandCard } from "./brand-card.tsx";
import { CategoriesCard } from "./categories-card.tsx";
import { NextSteps } from "./next-steps.tsx";
import { DataCheck } from "./data-check.tsx";
import { ProductContext, type Rights } from "./context.ts";
import { PhotosCard } from "./photos-card.tsx";
import { SeoCard } from "./seo-card.tsx";
import { AdvancedSeoCard } from "./seo-advanced-card.tsx";
import { DetailsCard, SpecsCard } from "./specs-card.tsx";
import { StatusCard } from "./status-card.tsx";
import { StockCard } from "./stock-card.tsx";

type Answer = { product: Product };

export function ProductScreen({
  id,
  rights,
  storeHost,
}: {
  id: string | null;
  rights: Rights;
  storeHost: string;
}) {
  if (!id) return <NotFound />;
  return <Loaded id={id} rights={rights} storeHost={storeHost} />;
}

function NotFound() {
  return (
    <main>
      <EmptyState
        title={PRODUCT.notFound.title}
        description={PRODUCT.notFound.description}
        action={
          <ButtonLink href="/catalogue" variant="secondary">
            {PRODUCT.back}
          </ButtonLink>
        }
      />
    </main>
  );
}

function Loaded({ id, rights, storeHost }: { id: string; rights: Rights; storeHost: string }) {
  const qc = useQueryClient();
  const key = useMemo(() => ["product", id], [id]);
  // The version the cards were filled from. A save first checks that nobody changed the product
  // since (the API itself has no such check for products), then moves it on to its own answer.
  const base = useRef<string | null>(null);
  const query = useQuery({
    queryKey: key,
    queryFn: async () => {
      const answer = await adminFetch<Answer>(productPath(id));
      base.current = answer.product.updated_at;
      return answer;
    },
    // Only "Load again" reads anew: the cards keep what was typed until then.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  // "Load again" fills the cards anew; a save of one card leaves the others' unsaved input alone.
  const [round, setRound] = useState(0);

  const reload = useCallback(async () => {
    await query.refetch();
    setRound((r) => r + 1);
  }, [query]);

  // One save at a time: each one's check reads the version after the previous save's answer, so
  // two cards saved back to back are not "changed meanwhile".
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const queued = useCallback(
    <T,>(write: (now: string) => Promise<T>) => {
      const run = queue.current.then(async () => {
        const now = await adminFetch<Answer>(productPath(id, "id,updated_at"));
        if (now.product.updated_at !== base.current) throw new ApiError(409);
        return write(now.product.updated_at);
      });
      // A failed save does not stop the next one.
      queue.current = run.catch(() => undefined);
      return run;
    },
    [id],
  );
  const save = useCallback(
    (body: Record<string, unknown>) =>
      queued(async (now) => {
        // The route table counts `additional_data` as more than text, so a text-only role (no
        // catalogue.edit) sends the bare body until it allows the version there too.
        const sent = rights.edit ? withExpected(body, now) : body;
        const answer = await adminFetch<Answer>(productPath(id), { method: "POST", body: sent });
        base.current = answer.product.updated_at;
        qc.setQueryData(key, answer);
      }),
    [id, key, qc, queued, rights.edit],
  );
  // The product's own routes answer without the product: read it again for the new version.
  const send = useCallback(
    <T,>(path: `/admin/products/${string}`, body: Record<string, unknown>) =>
      queued(async () => {
        const answer = await adminFetch<T>(path, { method: "POST", body });
        const fresh = await adminFetch<Answer>(productPath(id));
        base.current = fresh.product.updated_at;
        qc.setQueryData(key, fresh);
        return answer;
      }),
    [id, key, qc, queued],
  );

  if (query.isPending || (query.isError && query.isFetching)) return <LoadingState />;
  if (query.isError) {
    if (query.error instanceof ApiError && query.error.status === 404) return <NotFound />;
    const state = query.error instanceof ApiError ? query.error.state : "error";
    return <ErrorState state={state} onRetry={() => void reload()} />;
  }
  const product = query.data.product;
  // A draft has no live page yet.
  const preview = product.status === "published" ? livePageHref(storeHost, product.handle) : null;
  const old = oldAdminHref(storeHost, product.id);
  const skus = skusOf(product);
  const published = statusOf(product.status) === "published";

  return (
    <ProductContext.Provider value={{ product, rights, save, send, reload }}>
      <main className="flex flex-col gap-4">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="text-h2 break-words text-fg-primary">{product.title}</h1>
            <p className="text-body-sm text-fg-secondary">
              {published ? PRODUCT.status.published : PRODUCT.status.draft}
              {" · "}
              {PRODUCT.skus}: {skus.length ? skus.join(", ") : PRODUCT.noSku}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {old ? (
              <ButtonLink href={old} variant="ghost" target="_blank" rel="noreferrer">
                {PRODUCT.oldAdmin}
                <span className="sr-only">{PRODUCT.newTab}</span>
              </ButtonLink>
            ) : null}
            {preview ? (
              <ButtonLink href={preview} variant="secondary" target="_blank" rel="noreferrer">
                {PRODUCT.preview}
                <span className="sr-only">{PRODUCT.newTab}</span>
              </ButtonLink>
            ) : null}
          </div>
        </header>
        {rights.text || rights.edit ? null : (
          <p className="text-body text-fg-secondary">{PRODUCT.readOnly}</p>
        )}
        <NextSteps />
        <DataCheck />
        <div key={round} className="grid items-start gap-4 lg:grid-cols-3">
          <div className="flex flex-col gap-4 lg:col-span-2">
            <BasicsCard />
            <PhotosCard />
            <SpecsCard oldAdmin={old} />
            <DetailsCard />
            <BanglaCard />
            <SeoCard storeHost={storeHost} />
            <AdvancedSeoCard />
          </div>
          <div className="flex flex-col gap-4">
            <StatusCard />
            <StockCard />
            <BrandCard />
            <CategoriesCard />
            <ActivityCard storeHost={storeHost} />
          </div>
        </div>
      </main>
    </ProductContext.Provider>
  );
}
