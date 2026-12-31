"use client";

import {
  Alert,
  Badge,
  Button,
  Drawer,
  Input,
  Modal,
  Select,
  Skeleton,
  StockBadge,
} from "@technova/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState, type FormEvent } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { PRODUCT, SCREEN_STATES, STOCK as T } from "../../lib/messages.ts";
import { productPath } from "../../lib/product.ts";
import {
  BADGE,
  parseQuantity,
  STOCK_PRODUCT_FIELDS,
  stockSearch,
  stockSummary,
  unread,
  variantStock,
  type StockAnswer,
  type StockLocation,
  type StockRow,
  type StockVariant,
  type VariantStock,
} from "../../lib/stock.ts";
import { useProduct } from "./context.ts";

const CARD =
  "flex flex-col gap-4 rounded-tile border border-line-default bg-surface-card p-6 shadow-card";
const PAGE = 100;
/** Pages of Stock by location read at most: a name that many other products contain. */
const MAX_PAGES = 10;

type Me = { permissions: string[] };
type Stock = { locations: StockLocation[]; rows: StockRow[] };

/** This product's rows of Stock by location, found by its name (the route searches name or SKU). */
async function loadStock(productId: string, title: string): Promise<Stock> {
  const q = encodeURIComponent(stockSearch(title));
  const rows: StockRow[] = [];
  let locations: StockLocation[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const answer = await adminFetch<StockAnswer>(
      `/admin/stock-by-location?q=${q}&limit=${PAGE}&offset=${page * PAGE}`,
    );
    locations = answer.locations;
    rows.push(...answer.rows.filter((r) => r.product_id === productId));
    if ((page + 1) * PAGE >= answer.count) break;
  }
  return { locations, rows };
}

/**
 * Stock (issue 2317, B06 "Stock" tile and A10 Stock by location): units that can be sold, and per
 * location on hand and reserved. Without `stock.view` it is not drawn. Where a number can be
 * changed comes from the API (`editable`); switching counting on also needs the product-edit right.
 */
export function StockCard() {
  const { product, rights } = useProduct();
  const me = useQuery({
    queryKey: ["me"],
    queryFn: () => adminFetch<Me>("/admin/me/permissions"),
  });
  const has = new Set(me.data?.permissions ?? []);
  const canView = has.has("stock.view");
  const variants = useQuery({
    queryKey: ["stock-variants", product.id],
    queryFn: () =>
      adminFetch<{ product: { variants?: StockVariant[] | null } }>(
        productPath(product.id, STOCK_PRODUCT_FIELDS),
      ),
    enabled: canView,
    refetchOnWindowFocus: false,
  });
  const stock = useQuery({
    queryKey: ["stock", product.id],
    queryFn: () => loadStock(product.id, product.title),
    enabled: canView,
    refetchOnWindowFocus: false,
  });
  const titleId = useId();
  if (!canView) return null;
  const canSwitch = rights.edit && has.has("stock.edit");
  const failed = variants.error ?? stock.error;

  return (
    <section aria-labelledby={titleId} className={CARD}>
      <h2 id={titleId} className="text-h3 text-fg-primary">
        {T.title}
      </h2>
      {failed && !variants.isFetching && !stock.isFetching ? (
        <ReadError
          error={failed}
          onRetry={() => {
            void variants.refetch();
            void stock.refetch();
          }}
        />
      ) : !variants.data || !stock.data ? (
        <div role="status" className="flex flex-col gap-2">
          <span className="sr-only">{SCREEN_STATES.loading}</span>
          <Skeleton className="h-16 w-full" />
        </div>
      ) : (
        <Loaded
          views={variantStock(variants.data.product.variants ?? [], stock.data.rows)}
          locations={stock.data.locations}
          canSwitch={canSwitch}
          onRetry={() => void stock.refetch()}
        />
      )}
    </section>
  );
}

function ReadError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const state = error instanceof ApiError ? error.state : "error";
  const text = SCREEN_STATES[state];
  return (
    <Alert
      variant="error"
      live
      title={text.title}
      action={
        "action" in text && state !== "conflict" ? (
          <Button variant="secondary" onClick={onRetry}>
            {text.action}
          </Button>
        ) : null
      }
    >
      {text.body}
    </Alert>
  );
}

/** What a failed write says: "changed meanwhile" for a 409 (also the stock lock), else the shared state. */
function WriteError({ error }: { error: Error | null }) {
  if (!error) return null;
  const state = error instanceof ApiError ? error.state : "error";
  if (state === "session") return null;
  if (state === "conflict") {
    return (
      <Alert variant="warning" live title={T.changed.title}>
        {T.changed.body}
      </Alert>
    );
  }
  return (
    <Alert variant="error" live title={SCREEN_STATES[state].title}>
      {SCREEN_STATES[state].body}
    </Alert>
  );
}

function Loaded({
  views,
  locations,
  canSwitch,
  onRetry,
}: {
  views: VariantStock[];
  locations: StockLocation[];
  canSwitch: boolean;
  onRetry: () => void;
}) {
  const [open, setOpen] = useState(false);
  // Never "not counted" or 0 for a stock that was not read.
  if (unread(views).length) {
    return (
      <Alert
        variant="error"
        live
        title={T.unread.title}
        action={
          <Button variant="secondary" onClick={onRetry}>
            {SCREEN_STATES.error.action}
          </Button>
        }
      >
        {T.unread.body}
      </Alert>
    );
  }
  const summary = stockSummary(views, locations);
  const several = views.length > 1;
  return (
    <>
      {views
        .filter((v) => v.kind === "untracked")
        .map((v) => (
          <NotCounted key={v.id} view={v} several={several} canSwitch={canSwitch} />
        ))}
      {summary ? (
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
          className="flex flex-col items-start gap-1 rounded-tile border border-line-default bg-surface-page p-4 text-left hover:border-brand-primary focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          <span className="text-caption text-fg-secondary">{T.canBeSold}</span>
          <span className="text-body font-semibold text-fg-primary">
            {summary.atNoLocation ? T.noLocation : T.total(summary.units, summary.places)}
          </span>
          <StockBadge state={BADGE[summary.state]} variant="chip">
            {T.state[summary.state]}
          </StockBadge>
          <span className="text-body-sm font-semibold text-brand-primary-text">{T.open}</span>
        </button>
      ) : null}
      <Drawer
        open={open}
        onClose={() => setOpen(false)}
        title={T.panelTitle}
        closeLabel={PRODUCT.close}
      >
        <div className="flex flex-col gap-8">
          {views
            .filter((v) => v.kind !== "untracked")
            .map((v) => (
              <VariantPanel key={v.id} view={v} locations={locations} several={several} />
            ))}
        </div>
      </Drawer>
    </>
  );
}

/** The red note, and for roles allowed to edit the product the switch with a confirmation. */
function NotCounted({
  view,
  several,
  canSwitch,
}: {
  view: VariantStock;
  several: boolean;
  canSwitch: boolean;
}) {
  const { product } = useProduct();
  const qc = useQueryClient();
  const [asking, setAsking] = useState(false);
  const mutation = useMutation({
    mutationFn: async () => {
      await adminFetch(`/admin/products/${product.id}/variants/${view.id}`, {
        method: "POST",
        body: { manage_inventory: true },
      });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["stock-variants", product.id] }),
        qc.invalidateQueries({ queryKey: ["stock", product.id] }),
      ]);
    },
  });
  return (
    <div className="flex flex-col gap-3">
      <Alert variant="error">{several ? T.notCountedFor(T.variant(view.sku)) : T.notCounted}</Alert>
      {canSwitch ? (
        <div>
          <Button variant="secondary" loading={mutation.isPending} onClick={() => setAsking(true)}>
            {T.countOn}
          </Button>
        </div>
      ) : null}
      <WriteError error={mutation.error} />
      <Modal
        open={asking}
        onClose={() => setAsking(false)}
        title={T.countOnTitle}
        closeLabel={PRODUCT.close}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => setAsking(false)}>
              {T.cancel}
            </Button>
            <Button
              onClick={() => {
                setAsking(false);
                mutation.mutate();
              }}
            >
              {T.countOnConfirm}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-2 text-body text-fg-primary">
          {T.countOnBody.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      </Modal>
    </div>
  );
}

function VariantPanel({
  view,
  locations,
  several,
}: {
  view: VariantStock;
  locations: StockLocation[];
  several: boolean;
}) {
  const headingId = useId();
  const stocked = Object.keys(view.levels).length > 0;
  return (
    <section aria-labelledby={several ? headingId : undefined} className="flex flex-col gap-4">
      {several ? (
        <h3 id={headingId} className="text-body font-semibold text-fg-primary">
          {T.variant(view.sku)}
        </h3>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-body-sm text-fg-secondary">
        <span className="flex items-center gap-2">
          {T.stateLabel}
          <StockBadge state={BADGE[view.status]} variant="chip">
            {T.state[view.status]}
          </StockBadge>
        </span>
        <span>
          {T.canBeSold}: <strong className="text-fg-primary">{view.available}</strong>
        </span>
      </div>
      {view.kind === "kit" ? (
        <Alert variant="info">{T.kit}</Alert>
      ) : view.kind === "no_item" ? (
        <Alert variant="info">{T.noItem}</Alert>
      ) : null}
      {!stocked ? (
        <>
          <p className="text-body text-fg-primary">{T.noLocation}</p>
          {view.kind === "item" ? <StartCounting view={view} locations={locations} /> : null}
        </>
      ) : (
        <ul className="flex flex-col divide-y divide-line-default">
          {locations.map((place) => (
            <LocationRow key={place.id} view={view} place={place} />
          ))}
        </ul>
      )}
    </section>
  );
}

function LocationRow({ view, place }: { view: VariantStock; place: StockLocation }) {
  const level = view.levels[place.id];
  const editable = place.editable && view.kind === "item" && !!level;
  return (
    <li className="flex flex-col gap-2 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-body font-semibold text-fg-primary">{place.name}</span>
        {place.sells ? null : (
          <Badge variant="accent" title={T.notSoldHelp}>
            {T.notSold}
          </Badge>
        )}
      </div>
      {editable ? (
        <LevelForm itemId={view.itemId!} place={place} stocked={level.stocked} />
      ) : (
        <p className="text-body-sm text-fg-secondary">
          {T.onHand}:{" "}
          <strong className="text-body text-fg-primary">
            {level ? level.stocked : T.notStocked}
          </strong>
        </p>
      )}
      {level ? (
        <p className="text-caption text-fg-secondary">
          {T.reserved}: {level.reserved}, {T.reservedHelp}
        </p>
      ) : null}
    </li>
  );
}

/**
 * One location's number. The save carries the number that was shown (`expected_quantity`): when
 * the stock changed since, the API writes nothing and answers 409; the new number is read and the
 * typed one stays for a second save.
 */
function LevelForm({
  itemId,
  place,
  stocked,
}: {
  itemId: string;
  place: StockLocation;
  stocked: number;
}) {
  const { product } = useProduct();
  const qc = useQueryClient();
  const [typed, setTyped] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const errorId = useId();
  const mutation = useMutation({
    mutationFn: async (quantity: number) => {
      try {
        await adminFetch(`/admin/inventory-items/${itemId}/location-levels/${place.id}`, {
          method: "POST",
          body: { stocked_quantity: quantity, expected_quantity: stocked },
        });
      } catch (error) {
        if (error instanceof ApiError && error.state === "conflict") {
          await qc.invalidateQueries({ queryKey: ["stock", product.id] });
        }
        throw error;
      }
      await qc.invalidateQueries({ queryKey: ["stock", product.id] });
      setTyped(null);
    },
  });
  const value = typed ?? String(stocked);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const quantity = parseQuantity(value);
    setInvalid(quantity === null);
    if (quantity === null || mutation.isPending) return;
    mutation.mutate(quantity);
  }

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-start gap-2">
        <span aria-hidden className="mt-3 text-body-sm text-fg-secondary">
          {T.onHand}:
        </span>
        <Input
          label={T.onHandAt(place.name)}
          hideLabel
          inputMode="numeric"
          className="w-28"
          value={value}
          onChange={(e) => {
            setTyped(e.target.value);
            setInvalid(false);
            if (mutation.isSuccess) mutation.reset();
          }}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? errorId : undefined}
        />
        <Button type="submit" variant="secondary" loading={mutation.isPending}>
          {mutation.isPending ? PRODUCT.saving : PRODUCT.save}
        </Button>
      </div>
      {invalid ? (
        <p id={errorId} role="alert" className="text-caption text-status-danger-text">
          {T.quantityError}
        </p>
      ) : null}
      <p role="status" className="text-body-sm text-status-success-text">
        {mutation.isSuccess ? PRODUCT.saved : ""}
      </p>
      <WriteError error={mutation.error} />
    </form>
  );
}

/** The first stock of a product: link it to a location the staff member may change, with a number. */
function StartCounting({ view, locations }: { view: VariantStock; locations: StockLocation[] }) {
  const { product } = useProduct();
  const qc = useQueryClient();
  const places = locations.filter((l) => l.editable);
  const [place, setPlace] = useState("");
  const [quantity, setQuantity] = useState("0");
  const [errors, setErrors] = useState<{ place?: boolean; quantity?: boolean }>({});
  const mutation = useMutation({
    mutationFn: async (body: { location_id: string; stocked_quantity: number }) => {
      await adminFetch(`/admin/inventory-items/${view.itemId}/location-levels`, {
        method: "POST",
        body,
      });
      await qc.invalidateQueries({ queryKey: ["stock", product.id] });
    },
  });
  if (!places.length) return <p className="text-body-sm text-fg-secondary">{T.noRightToStart}</p>;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const n = parseQuantity(quantity);
    const next = { place: !place, quantity: n === null };
    setErrors(next);
    if (next.place || n === null || mutation.isPending) return;
    mutation.mutate({ location_id: place, stocked_quantity: n });
  }

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-3">
      <Select
        label={T.startAt}
        placeholder={T.chooseLocation}
        options={places.map((l) => ({ value: l.id, label: l.name }))}
        value={place}
        onChange={(e) => {
          setPlace(e.target.value);
          setErrors((now) => ({ ...now, place: false }));
        }}
        error={errors.place ? T.chooseLocation : undefined}
      />
      <Input
        label={T.startQuantity}
        inputMode="numeric"
        className="w-40"
        value={quantity}
        onChange={(e) => {
          setQuantity(e.target.value);
          setErrors((now) => ({ ...now, quantity: false }));
        }}
        error={errors.quantity ? T.quantityError : undefined}
      />
      <div>
        <Button type="submit" loading={mutation.isPending}>
          {T.start}
        </Button>
      </div>
      <WriteError error={mutation.error} />
    </form>
  );
}
