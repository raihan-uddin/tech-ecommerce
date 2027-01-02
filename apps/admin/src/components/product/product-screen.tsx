"use client";

import { ButtonLink, cx } from "@technova/ui";
import { IconEye } from "@technova/ui/icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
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
import { PageHeader, pillClass } from "../ui/index.ts";
import { ActivityCard } from "./activity-card.tsx";
import { BanglaCard } from "./bangla-card.tsx";
import { BasicsCard } from "./basics-card.tsx";
import { BrandCard } from "./brand-card.tsx";
import { CategoriesCard } from "./categories-card.tsx";
import { NeedsWork } from "./needs-work.tsx";
import { NextSteps } from "./next-steps.tsx";
import { DataCheck } from "./data-check.tsx";
import { CardScope, ProductContext, type Rights, type SaveBody } from "./context.ts";
import { QuantityPricesCard } from "./quantity-prices-card.tsx";
import { SeoCard } from "./seo-card.tsx";
import { AdvancedSeoCard } from "./seo-advanced-card.tsx";
import { SaleCards } from "./sale-card.tsx";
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

/**
 * The sticky head's height, as `--product-head` on the page: a link to a card stops below it
 * however many lines the name and the "Needs work" items take (issue 2370).
 */
function measureHead(head: HTMLElement | null) {
  if (!head) return;
  const size = new ResizeObserver(() =>
    head.parentElement?.style.setProperty("--product-head", `${head.offsetHeight}px`),
  );
  size.observe(head);
  return () => size.disconnect();
}

/**
 * A link from another screen to one card (`/catalogue/products/<id>#seo`, issue 587): the cards
 * exist only once the product has loaded, so the browser cannot go there by itself. After the
 * head has its height, so the card stops below it.
 */
function toLinkedCard(main: HTMLElement | null) {
  const id = main && window.location.hash.length > 1 ? window.location.hash.slice(1) : "";
  if (id) requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView());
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
  /*
   * A card's own "Load again" (review of #2409) reads the product and fills that card anew, and
   * every other card without unsaved changes. A card with unsaved changes keeps what was typed
   * and the version it was filled from: it is "stale", and its own save stops with "changed
   * meanwhile" instead of writing over the change it has not seen.
   */
  const [rounds, setRounds] = useState<Record<string, number>>({});
  const scopes = useRef(new Set<string>());
  const dirtyParts = useRef(new Map<string, number>());
  const stale = useRef(new Set<string>());
  const markDirty = useCallback((scope: string, on: boolean) => {
    const n = (dirtyParts.current.get(scope) ?? 0) + (on ? 1 : -1);
    if (n > 0) dirtyParts.current.set(scope, n);
    else dirtyParts.current.delete(scope);
  }, []);

  /** After reading anew: fills every card without unsaved changes, but `keep`; the rest is stale. */
  const refill = useCallback((first: string[], keep?: string) => {
    const names = [...first];
    for (const name of scopes.current) {
      if (first.includes(name)) continue;
      if (dirtyParts.current.has(name)) stale.current.add(name);
      else if (name !== keep) names.push(name);
    }
    setRounds((r) => {
      const next = { ...r };
      for (const name of names) next[name] = (next[name] ?? 0) + 1;
      return next;
    });
  }, []);
  const reload = useCallback(
    async (scope?: string) => {
      await query.refetch();
      if (!scope) {
        stale.current.clear();
        setRound((r) => r + 1);
        return;
      }
      stale.current.delete(scope);
      refill([scope]);
    },
    [query, refill],
  );

  // One save at a time: each one's check reads the version after the previous save's answer, so
  // two cards saved back to back are not "changed meanwhile".
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const queued = useCallback(
    <T,>(write: (now: string) => Promise<T>, scope?: string) => {
      const run = queue.current.then(async () => {
        if (scope && stale.current.has(scope)) throw new ApiError(409);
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
    (body: SaveBody, scope?: string) =>
      queued(async (now) => {
        const made = typeof body === "function" ? await body(now) : body;
        const answer = await adminFetch<Answer>(productPath(id), {
          method: "POST",
          body: withExpected(made, now),
        });
        base.current = answer.product.updated_at;
        qc.setQueryData(key, answer);
      }, scope),
    [id, key, qc, queued],
  );
  const refresh = useCallback(
    async (scope: string) => {
      const fresh = await adminFetch<Answer>(productPath(id));
      base.current = fresh.product.updated_at;
      qc.setQueryData(key, fresh);
      refill([], scope);
    },
    [id, key, qc, refill],
  );
  // The product's own routes answer without the product: read it again for the new version.
  const send = useCallback(
    <T,>(path: `/admin/products/${string}`, body: Record<string, unknown>, scope?: string) =>
      queued(async () => {
        const answer = await adminFetch<T>(path, { method: "POST", body });
        const fresh = await adminFetch<Answer>(productPath(id));
        base.current = fresh.product.updated_at;
        qc.setQueryData(key, fresh);
        return answer;
      }, scope),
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

  const screen = {
    product,
    rights,
    save: (body: SaveBody) => save(body),
    send,
    reload,
    refresh,
    markDirty,
  };
  // Each card's saves carry its name, for the "stale" check above.
  const scoped = (name: string, card: ReactNode) => {
    scopes.current.add(name);
    return (
      <CardScope.Provider key={`${name}-${rounds[name] ?? 0}`} value={name}>
        <ProductContext.Provider
          value={{
            ...screen,
            save: (body, fresh) => save(body, fresh ? undefined : name),
            send: (path, body) => send(path, body, name),
          }}
        >
          {card}
        </ProductContext.Provider>
      </CardScope.Provider>
    );
  };

  return (
    <ProductContext.Provider value={screen}>
      <main ref={toLinkedCard} className="flex flex-col gap-4">
        {/* B06 149:2604, kept in view while the cards scroll (from md: on a phone it would
            take half the screen). */}
        <div
          ref={measureHead}
          className="z-30 -mx-1 bg-surface-page px-1 pb-1 md:sticky md:top-(--admin-bar)"
        >
          <PageHeader
            title={product.title}
            meta={
              <span className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <span
                  className={cx(
                    "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-body-sm font-semibold",
                    published
                      ? "bg-status-success-soft text-status-success-text"
                      : "bg-surface-tile text-fg-secondary",
                  )}
                >
                  <span
                    aria-hidden
                    className={cx(
                      "size-1.5 rounded-full",
                      published ? "bg-status-success" : "bg-fg-muted",
                    )}
                  />
                  {published ? PRODUCT.status.published : PRODUCT.status.draft}
                </span>
                <span>
                  {PRODUCT.skus}: {skus.length ? skus.join(", ") : PRODUCT.noSku}
                </span>
                <NeedsWork oldAdmin={old} />
              </span>
            }
            actions={
              <>
                {old ? (
                  <a href={old} target="_blank" rel="noreferrer" className={pillClass("ghost")}>
                    {PRODUCT.oldAdmin}
                    <span className="sr-only">{PRODUCT.newTab}</span>
                  </a>
                ) : null}
                {preview ? (
                  <a
                    href={preview}
                    target="_blank"
                    rel="noreferrer"
                    className={pillClass("secondary")}
                  >
                    <IconEye size={16} aria-hidden />
                    {PRODUCT.preview}
                    <span className="sr-only">{PRODUCT.newTab}</span>
                  </a>
                ) : null}
              </>
            }
          />
        </div>
        {rights.text || rights.edit ? null : (
          <p className="text-body text-fg-secondary">{PRODUCT.readOnly}</p>
        )}
        <NextSteps />
        {scoped("data-check", <DataCheck />)}
        {/* B06 149:2612: the cards, and a narrow column on the right from lg. */}
        <div
          key={round}
          className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_--spacing(80)] xl:grid-cols-[minmax(0,1fr)_--spacing(95)] lg:grid-rows-[auto_1fr]"
        >
          {/* First in the page, so a phone shows the short cards before the long ones; from lg
              it is the right column (issue 2400). */}
          <div className="flex min-w-0 flex-col gap-4 lg:col-start-2 lg:row-start-1">
            {scoped("status", <StatusCard />)}
            {scoped("stock", <StockCard />)}
            {scoped("brand", <BrandCard />)}
            {scoped("categories", <CategoriesCard />)}
          </div>
          <div className="flex min-w-0 flex-col gap-4 lg:col-start-1 lg:row-span-2 lg:row-start-1">
            {scoped("basics", <BasicsCard />)}
            {scoped("sale", <SaleCards />)}
            {scoped("quantity-prices", <QuantityPricesCard />)}
            {scoped("specs", <SpecsCard oldAdmin={old} />)}
            {scoped("details", <DetailsCard />)}
            {scoped("bangla", <BanglaCard />)}
            {scoped("seo", <SeoCard storeHost={storeHost} />)}
            {scoped("seo-advanced", <AdvancedSeoCard />)}
          </div>
          {/* Last on a phone; from lg under the short cards. */}
          <div className="min-w-0 empty:hidden lg:col-start-2 lg:row-start-2">
            {scoped("activity", <ActivityCard storeHost={storeHost} />)}
          </div>
        </div>
      </main>
    </ProductContext.Provider>
  );
}
