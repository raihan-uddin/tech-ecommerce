"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Modal } from "@technova/ui";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError, type ApiState } from "../../lib/api-state.ts";
import { productsHref, withContent, type Brand, type BrandRights } from "../../lib/brands.ts";
import { BRANDS, PRODUCT, SCREEN_STATES } from "../../lib/messages.ts";
import { livePageHref } from "../../lib/product.ts";
import { EmptyState, ErrorState, LoadingState } from "../screen-state.tsx";
import { Card, PageHeader, pillClass, useToast } from "../ui/index.ts";
import type { Reload } from "./brand-card.tsx";
import { ShownPill } from "./brands-list.tsx";
import { DetailsCard } from "./details-card.tsx";
import {
  BadgesCard,
  BestSellersCard,
  BottomCard,
  FaqsCard,
  IntroCard,
  SeoCard,
  SeriesCard,
} from "./text-cards.tsx";

const LIST = "/catalogue/brands";
const BACK = { href: LIST, label: BRANDS.back };

/** One brand (issue 394): itself, the texts of its page, its products, and deleting it. */
export function BrandScreen({
  id,
  rights,
  storeHost,
}: {
  /** Null: the address holds no brand id. */
  id: string | null;
  rights: BrandRights;
  storeHost: string;
}) {
  const main = useRef<HTMLElement>(null);
  const [round, setRound] = useState(0);
  const query = useQuery({
    queryKey: ["brand-screen", id],
    queryFn: async () => (await adminFetch<{ brand: Brand }>(`/admin/brands/${id}`)).brand,
    enabled: id !== null,
    // The cards keep their own copy: a silent reload would not reach them, and an old copy would
    // start a save from an old version.
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  // Every card starts again from the brand as it is now.
  async function reload(): Promise<ApiState | null> {
    const { isSuccess, error } = await query.refetch();
    if (!isSuccess) return error instanceof ApiError ? error.state : "error";
    setRound((n) => n + 1);
    main.current?.focus();
    return null;
  }

  const missing = id === null || (query.error instanceof ApiError && query.error.status === 404);
  return (
    <main ref={main} tabIndex={-1} className="flex flex-col gap-4 outline-none">
      {missing ? (
        <>
          <PageHeader title={BRANDS.title} back={BACK} />
          <EmptyState title={BRANDS.notFound.title} description={BRANDS.notFound.description} />
        </>
      ) : query.data ? (
        <Editor
          key={round}
          loaded={query.data}
          rights={rights}
          storeHost={storeHost}
          onReload={reload}
        />
      ) : (
        <>
          <PageHeader title={BRANDS.title} back={BACK} />
          {query.isError ? (
            <ErrorState
              state={query.error instanceof ApiError ? query.error.state : "error"}
              onRetry={() => void query.refetch()}
            />
          ) : (
            <LoadingState />
          )}
        </>
      )}
    </main>
  );
}

function Editor({
  loaded,
  rights,
  storeHost,
  onReload,
}: {
  loaded: Brand;
  rights: BrandRights;
  storeHost: string;
  onReload: Reload;
}) {
  const qc = useQueryClient();
  const [brand, setBrand] = useState(loaded);
  // The version the next save starts from: the answer of the last one. One save at a time, so two
  // cards saved quickly after each other do not look like two people.
  const version = useRef(loaded.updated_at);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  function write<T>(
    path: `/admin/${string}`,
    body: object,
    done: (answer: T) => string | undefined,
  ) {
    const run = queue.current.then(async () => {
      const answer = await adminFetch<T>(path, {
        method: "POST",
        body: { ...body, expected_updated_at: version.current },
      });
      version.current = done(answer);
      // The list, and the pickers and filters that show its name.
      void qc.invalidateQueries({ queryKey: ["brands"] });
      void qc.invalidateQueries({ queryKey: ["brand", brand.id] });
    });
    queue.current = run.catch(() => undefined);
    return run;
  }

  const base = `/admin/brands/${brand.id}` as const;
  const saveDetails = (body: object) =>
    write<{ brand: Brand }>(base, body, (answer) => {
      setBrand((b) => ({ ...b, ...answer.brand }));
      return answer.brand.updated_at;
    });
  const saveText = (body: object) =>
    write<{ content: Record<string, unknown>; updated_at?: string }>(
      `${base}/content`,
      body,
      (answer) => {
        setBrand((b) => withContent(b, answer));
        return answer.updated_at;
      },
    );

  // A hidden brand, or one without products, has no page on the shop.
  const shop =
    brand.is_active && brand.product_count !== 0 ? livePageHref(storeHost, "brand") : null;
  const text = { brand, onSave: rights.text ? saveText : undefined, onReload };
  return (
    <>
      <PageHeader
        title={brand.name}
        meta={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span className="break-all">/brand/{brand.handle}</span>
            <ShownPill shown={brand.is_active} />
          </span>
        }
        back={BACK}
        actions={
          shop ? (
            <a
              href={`${shop}/${encodeURIComponent(brand.handle)}`}
              target="_blank"
              rel="noreferrer"
              className={pillClass("secondary")}
            >
              {BRANDS.view}
              <span className="sr-only">{BRANDS.newTab}</span>
            </a>
          ) : null
        }
      />
      {rights.edit ? null : (
        <Alert variant="info">{rights.text ? BRANDS.textOnly : BRANDS.readOnly}</Alert>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-2">
          <DetailsCard
            brand={brand}
            onSave={rights.edit ? saveDetails : undefined}
            onReload={onReload}
          />
          <p className="px-1 text-body-sm text-fg-secondary">{BRANDS.text.help(brand.handle)}</p>
          <IntroCard {...text} />
          <BottomCard {...text} />
          <FaqsCard {...text} />
          <SeriesCard {...text} />
          <SeoCard {...text} />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <ProductsCard brand={brand} />
          <BestSellersCard {...text} />
          <BadgesCard {...text} />
          {rights.edit ? <DeleteCard brand={brand} /> : null}
        </div>
      </div>
    </>
  );
}

function ProductsCard({ brand }: { brand: Brand }) {
  const T = BRANDS.productsCard;
  return (
    <Card title={T.title}>
      {brand.product_count === undefined ? null : (
        <p className="text-body text-fg-primary">{T.count(brand.product_count)}</p>
      )}
      <p className="text-body-sm text-fg-muted">{T.help}</p>
      {brand.product_count === 0 ? null : (
        <a href={productsHref(brand.id)} className={pillClass("secondary", "w-fit")}>
          {T.see}
        </a>
      )}
    </Card>
  );
}

/** Only a brand without products can go (the API's rule); what happens to its address is said. */
function DeleteCard({ brand }: { brand: Brand }) {
  const T = BRANDS.remove;
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const [asking, setAsking] = useState(false);
  const mutation = useMutation({
    mutationFn: () => adminFetch(`/admin/brands/${brand.id}`, { method: "DELETE" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["brands"] });
      toast({ variant: "success", message: T.done(brand.name) });
      router.push(LIST);
    },
    onSettled: () => setAsking(false),
  });
  const products = brand.product_count ?? 0;
  const { error } = mutation;
  const status = error instanceof ApiError ? error.status : null;
  const why =
    status === 400
      ? T.refused
      : status === 403
        ? T.forbidden
        : status === 502 || status === 503 || status === 504
          ? SCREEN_STATES.unavailable.title
          : T.failed;
  return (
    <Card title={T.title}>
      <p className="text-body-sm text-fg-secondary">{products > 0 ? T.inUse(products) : T.free}</p>
      {error && status !== 401 ? (
        <Alert variant="error" live>
          {why}
        </Alert>
      ) : null}
      {products > 0 ? null : (
        <button
          type="button"
          onClick={() => {
            mutation.reset();
            setAsking(true);
          }}
          className={pillClass("secondary", "w-fit text-status-danger-text")}
        >
          {T.button}
        </button>
      )}
      <Modal
        open={asking}
        onClose={() => setAsking(false)}
        title={T.confirmTitle(brand.name)}
        closeLabel={PRODUCT.close}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => setAsking(false)}>
              {T.cancel}
            </Button>
            <Button disabled={mutation.isPending} onClick={() => mutation.mutate()}>
              {T.confirm}
            </Button>
          </div>
        }
      >
        <p className="text-body text-fg-primary">{T.confirmBody(brand.handle)}</p>
      </Modal>
    </Card>
  );
}

/** Add a brand: the brand itself first, then its own screen for the texts. */
export function NewBrandScreen() {
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  return (
    <main className="flex flex-col gap-4">
      <PageHeader title={BRANDS.add} back={BACK} />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="min-w-0 lg:col-span-2">
          <DetailsCard
            brand={null}
            onSave={async (body) => {
              const { brand } = await adminFetch<{ brand: Brand }>("/admin/brands", {
                method: "POST",
                body,
              });
              void qc.invalidateQueries({ queryKey: ["brands"] });
              toast({ variant: "success", message: BRANDS.details.created(brand.name) });
              router.push(`${LIST}/${brand.id}`);
            }}
          />
        </div>
      </div>
    </main>
  );
}
