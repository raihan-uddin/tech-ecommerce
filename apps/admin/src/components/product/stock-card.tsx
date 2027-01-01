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
import { useContext, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { activityKey } from "../../lib/activity.ts";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { PRODUCT, SCREEN_STATES, STOCK as T } from "../../lib/messages.ts";
import {
  BADGE,
  isUnsaved,
  onHandAt,
  openDraft,
  parseQuantity,
  readStock,
  stockSummary,
  StockUnreadError,
  type Draft,
  type ProductStock,
  type StockLocation,
  type VariantStock,
} from "../../lib/stock.ts";
import { CardScope, useProduct } from "./context.ts";
import { useLeaveWarning } from "./use-leave-warning.ts";

const CARD =
  "flex flex-col gap-4 rounded-tile border border-line-default bg-surface-card p-6 shadow-card";

/** The draft of a stock item's first count, next to its drafts per location. */
const FIRST = "first";

/** What the number boxes share. It lives on the card: closing the panel loses nothing typed. */
type Editing = {
  draft: (itemId: string, place: string) => Draft | undefined;
  setDraft: (itemId: string, place: string, draft: Draft | undefined) => void;
  /** Saved, and not typed in since. */
  saved: (itemId: string, place: string) => boolean;
  save: (itemId: string, place: string, quantity: number, draft: Draft) => Promise<void>;
  start: (itemId: string, place: StockLocation, quantity: number, draft: Draft) => Promise<void>;
  /** The last read failed: the numbers on hand are old, and nothing can be saved. */
  stale: boolean;
};

/**
 * Stock (issue 2317, B06 "Stock" tile and A10 Stock by location): units that can be sold, and per
 * location on hand and reserved. Without `stock.view` (read on the server) it is not drawn. Where a
 * number can be changed comes from the API (`editable`); switching counting on also needs the
 * product-edit right.
 */
export function StockCard() {
  return useProduct().rights.stockView ? <Card /> : null;
}

function Card() {
  const { product, rights } = useProduct();
  const qc = useQueryClient();
  const key = ["stock", product.id];
  const stock = useQuery({
    queryKey: key,
    queryFn: () => readStock(product.id),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    // Offline, a read fails like any other instead of waiting with the old numbers on the screen.
    networkMode: "always",
  });
  const [open, setOpen] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, Draft | undefined>>({});
  const [notice, setNotice] = useState("");
  const titleId = useId();
  const unsaved = Object.values(drafts).some(isUnsaved);
  useLeaveWarning(unsaved);

  // After "Count stock" its button is gone: the focus goes on to the tile.
  const tile = useRef<HTMLButtonElement>(null);
  const [toTile, setToTile] = useState(false);
  useEffect(() => {
    if (!toTile || !tile.current) return;
    tile.current.focus();
    setToTile(false);
  });

  /** Reads the stock again, to the end; undefined when that failed. */
  async function reread(): Promise<ProductStock | undefined> {
    await qc.invalidateQueries({ queryKey: key });
    // Another save may have started a newer read in the place of this one.
    while (qc.getQueryState(key)?.fetchStatus === "fetching") {
      await qc.refetchQueries({ queryKey: key }, { cancelRefetch: false });
    }
    // After the stock: the log gets its entry as the save's answer goes out.
    void qc.invalidateQueries({ queryKey: activityKey(product.id) });
    const now = qc.getQueryState<ProductStock>(key);
    return now?.status === "success" ? now.data : undefined;
  }

  const at = (itemId: string, place: string) => `${itemId}:${place}`;
  const change = (id: string, to: (draft: Draft | undefined) => Draft | undefined) =>
    setDrafts((all) => ({ ...all, [id]: to(all[id]) }));
  const readAt = () => qc.getQueryState(key)?.dataUpdatedAt ?? 0;

  /** One location's number, with the number that was seen; the typed one stays until it is saved. */
  async function save(itemId: string, place: string, quantity: number, sent: Draft) {
    const id = at(itemId, place);
    change(id, () => ({ ...sent, savedAt: undefined, problem: undefined, saving: true }));
    try {
      await adminFetch(`/admin/inventory-items/${itemId}/location-levels/${place}`, {
        method: "POST",
        body: { stocked_quantity: quantity, expected_quantity: sent.seen },
      });
    } catch (error) {
      const state = error instanceof ApiError ? error.state : "error";
      let next: Partial<Draft> = { problem: state };
      if (state === "conflict") {
        // The API says 409 for a changed number and for the stock lock: the new number tells.
        const now = onHandAt(await reread(), itemId, place);
        if (now === undefined) next = { problem: "unclear" };
        else if (now === sent.seen) next = { problem: "busy" };
        else next = { now, seen: now, started: false };
      }
      change(id, (d) => d && { ...d, ...next, saving: false });
      return;
    }
    const savedAt = readAt();
    // What was typed during the save is a new number, on top of the one just saved.
    change(id, (d) =>
      d?.text === sent.text
        ? { text: d.text, seen: quantity, savedAt, saving: true }
        : d && { text: d.text, seen: quantity, saving: true },
    );
    await reread();
    change(id, (d) => d && { ...d, saving: false });
  }

  /**
   * The first count: links the product to a location. The API refuses one that has a number
   * already (someone started meanwhile): that number is shown, and the typed one waits beside it.
   */
  async function start(itemId: string, place: StockLocation, quantity: number, sent: Draft) {
    const id = at(itemId, FIRST);
    change(id, () => ({ ...sent, problem: undefined, saving: true }));
    try {
      await adminFetch(`/admin/inventory-items/${itemId}/location-levels`, {
        method: "POST",
        body: { location_id: place.id, stocked_quantity: quantity },
      });
    } catch (error) {
      const state = error instanceof ApiError ? error.state : "error";
      const now = onHandAt(await reread(), itemId, place.id);
      if (now !== undefined) {
        change(at(itemId, place.id), () => ({ text: sent.text, seen: now, now, started: true }));
        change(id, () => undefined);
        return;
      }
      change(
        id,
        (d) => d && { ...d, problem: state === "conflict" ? "busy" : state, saving: false },
      );
      return;
    }
    change(id, (d) => d && { ...d, savedAt: readAt() });
    await reread();
    change(id, (d) => d && { ...d, saving: false });
    setNotice(T.startDone(quantity, place.name));
  }

  const { data, error } = stock;
  const views = data?.views ?? [];
  const counted = views.filter((v) => v.kind !== "untracked");
  const summary = data ? stockSummary(data.views, data.locations) : null;
  const editing: Editing = {
    draft: (itemId, place) => openDraft(drafts[at(itemId, place)], stock.dataUpdatedAt),
    setDraft: (itemId, place, draft) => change(at(itemId, place), () => draft),
    saved: (itemId, place) => {
      const draft = drafts[at(itemId, place)];
      return !!draft && !isUnsaved(draft) && !draft.saving;
    },
    save,
    start,
    stale: !!error,
  };
  // The error stays until a read succeeds, also while Retry runs.
  const failed = (old: boolean) =>
    error ? (
      <ReadError
        error={error}
        old={old}
        retrying={stock.isFetching}
        onRetry={() => void stock.refetch()}
      />
    ) : null;
  const said = (
    <p role="status" className="text-body-sm text-status-success-text">
      {notice}
    </p>
  );

  return (
    <section aria-labelledby={titleId} className={CARD}>
      <div>
        <h2 id={titleId} className="text-h3 text-fg-primary">
          {T.title}
        </h2>
        {open ? null : said}
      </div>
      {failed(false)}
      {stock.isPending ? (
        <div role="status" className="flex flex-col gap-2">
          <span className="sr-only">{SCREEN_STATES.loading}</span>
          <Skeleton className="h-16 w-full" />
        </div>
      ) : null}
      {error
        ? null
        : views
            .filter((v) => v.kind === "untracked")
            .map((v) => (
              <NotCounted
                key={v.id}
                view={v}
                several={views.length > 1}
                // The variant route's rights for `manage_inventory`: catalogue.edit and stock.edit.
                canSwitch={rights.edit && rights.stockEdit}
                reread={reread}
                onCounted={() => {
                  setNotice(T.countOnDone);
                  setToTile(true);
                }}
              />
            ))}
      {summary && data ? (
        <button
          ref={tile}
          type="button"
          aria-haspopup="dialog"
          onClick={() => {
            setNotice("");
            setOpen(true);
          }}
          className="flex flex-col items-start gap-1 rounded-tile border border-line-default bg-surface-page p-4 text-left hover:border-brand-primary focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          {/* After a failed read the old number is not shown as today's. */}
          {error ? null : (
            <>
              <span className="text-caption text-fg-secondary">{T.canBeSold}</span>
              <span className="text-body font-semibold text-fg-primary">
                {summary.atNoLocation ? T.noLocation : T.total(summary.units, summary.places)}
              </span>
              <StockBadge state={BADGE[data.state]} variant="chip">
                {T.state[data.state]}
              </StockBadge>
            </>
          )}
          <span className="text-body-sm font-semibold text-brand-primary-text">{T.open}</span>
        </button>
      ) : null}
      {unsaved && !open ? <Alert variant="warning">{T.unsaved}</Alert> : null}
      <Drawer
        open={open}
        onClose={() => {
          setNotice("");
          // What is saved is settled; the rest waits for the panel to open again.
          setDrafts((all) =>
            Object.fromEntries(
              Object.entries(all).filter(([, d]) => d && (isUnsaved(d) || d.saving || error)),
            ),
          );
          setOpen(false);
        }}
        title={T.panelTitle}
        closeLabel={PRODUCT.close}
      >
        {said}
        <div className="flex flex-col gap-8">
          {failed(true)}
          {counted.map((v) => (
            <VariantPanel
              key={v.id}
              view={v}
              locations={data!.locations}
              several={views.length > 1}
              editing={editing}
            />
          ))}
        </div>
      </Drawer>
    </section>
  );
}

/** Why the stock could not be read. `old`: the last numbers stay below, and it says so. */
function ReadError({
  error,
  old,
  retrying,
  onRetry,
}: {
  error: Error;
  old: boolean;
  retrying: boolean;
  onRetry: () => void;
}) {
  const state = error instanceof ApiError ? error.state : "error";
  const text = error instanceof StockUnreadError ? T.unread : SCREEN_STATES[state];
  return (
    <Alert
      variant="error"
      live
      title={text.title}
      action={
        state === "forbidden" || state === "session" ? null : (
          <Button variant="secondary" loading={retrying} onClick={onRetry}>
            {SCREEN_STATES.error.action}
          </Button>
        )
      }
    >
      {text.body}
      {old ? ` ${T.oldNumbers}` : null}
    </Alert>
  );
}

/** Why a number was not saved. Nothing for an ended session: the page is leaving. */
function SaveProblem({ problem }: { problem: Draft["problem"] }) {
  if (!problem || problem === "session") return null;
  const text =
    problem === "busy"
      ? T.busy
      : problem === "unclear"
        ? T.unclear
        : problem === "error"
          ? T.notSaved
          : SCREEN_STATES[problem];
  return (
    <Alert variant={problem === "busy" ? "warning" : "error"} live title={text.title}>
      {text.body}
    </Alert>
  );
}

const nameOf = (view: VariantStock) => T.variant(view.title, view.sku);

/** The red note, and for roles allowed to edit the product the switch with a confirmation. */
function NotCounted({
  view,
  several,
  canSwitch,
  reread,
  onCounted,
}: {
  view: VariantStock;
  several: boolean;
  canSwitch: boolean;
  reread: () => Promise<ProductStock | undefined>;
  onCounted: () => void;
}) {
  const { product, send, reload } = useProduct();
  const scope = useContext(CardScope);
  const name = several ? nameOf(view) : null;
  const [asking, setAsking] = useState(false);
  const mutation = useMutation({
    mutationFn: async () => {
      // In the screen's save queue: it changes the product, like every card's save.
      let failure: unknown;
      try {
        await send(`/admin/products/${product.id}/variants/${view.id}`, { manage_inventory: true });
      } catch (error) {
        failure = error;
      }
      // Also after a failure: it may have been saved, with only the answer lost.
      const now = await reread();
      if (now?.views.some((v) => v.id === view.id && v.kind !== "untracked")) onCounted();
      else if (failure) throw failure;
    },
  });
  const problem =
    mutation.error instanceof ApiError ? mutation.error.state : mutation.error ? "error" : null;
  return (
    <div className="flex flex-col gap-3">
      <Alert variant="error">{name ? T.notCountedFor(name) : T.notCounted}</Alert>
      {view.kit ? <Alert variant="info">{T.kit}</Alert> : null}
      {canSwitch && view.canCountOn ? (
        <div>
          <Button variant="secondary" loading={mutation.isPending} onClick={() => setAsking(true)}>
            {T.countOn}
          </Button>
        </div>
      ) : null}
      {problem === "conflict" ? (
        <Alert
          variant="warning"
          live
          title={SCREEN_STATES.conflict.title}
          action={
            <Button variant="secondary" onClick={() => void reload(scope)}>
              {SCREEN_STATES.conflict.action}
            </Button>
          }
        >
          {SCREEN_STATES.conflict.body}
        </Alert>
      ) : problem === "error" ? (
        <Alert variant="error" live title={T.countOnFailed.title}>
          {T.countOnFailed.body}
        </Alert>
      ) : (
        <SaveProblem problem={problem ?? undefined} />
      )}
      <Modal
        open={asking}
        onClose={() => setAsking(false)}
        title={T.countOnTitle(name)}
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
          {T.countOnBody(name, view.backorder).map((line) => (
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
  editing,
}: {
  view: VariantStock;
  locations: StockLocation[];
  several: boolean;
  editing: Editing;
}) {
  const headingId = useId();
  const stocked = Object.keys(view.levels).length > 0;
  // Typed here, then someone else started at a location: it stays until it is saved or cleared.
  const typedFirst = !!view.itemId && isUnsaved(editing.draft(view.itemId, FIRST));
  return (
    <section aria-labelledby={several ? headingId : undefined} className="flex flex-col gap-4">
      {several ? (
        <h3 id={headingId} className="text-body font-semibold text-fg-primary">
          {nameOf(view)}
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
      {stocked ? (
        <ul className="flex flex-col divide-y divide-line-default">
          {locations.map((place) => (
            <LocationRow key={place.id} view={view} place={place} editing={editing} />
          ))}
        </ul>
      ) : view.kind === "no_item" ? (
        <p className="text-body text-fg-primary">{T.noLocation}</p>
      ) : null}
      {view.kind === "item" && (!stocked || typedFirst) ? (
        <StartCounting
          itemId={view.itemId!}
          locations={locations}
          elsewhere={stocked}
          editing={editing}
        />
      ) : null}
    </section>
  );
}

function LocationRow({
  view,
  place,
  editing,
}: {
  view: VariantStock;
  place: StockLocation;
  editing: Editing;
}) {
  const level = view.levels[place.id];
  const editable = place.editable && view.kind === "item" && !!level;
  return (
    <li className="flex flex-col gap-2 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-body font-semibold text-fg-primary">{place.name}</span>
        {place.sells ? null : <Badge variant="accent">{T.notSold}</Badge>}
      </div>
      {place.sells ? null : <p className="text-caption text-fg-secondary">{T.notSoldHelp}</p>}
      {editable ? (
        <LevelForm itemId={view.itemId!} place={place} stocked={level.stocked} editing={editing} />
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

/** One location's number, and how its last save went. */
function LevelForm({
  itemId,
  place,
  stocked,
  editing,
}: {
  itemId: string;
  place: StockLocation;
  stocked: number;
  editing: Editing;
}) {
  const [invalid, setInvalid] = useState(false);
  const errorId = useId();
  const draft = editing.draft(itemId, place.id) ?? { text: String(stocked), seen: stocked };
  const saving = !!draft.saving;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const quantity = parseQuantity(draft.text);
    setInvalid(quantity === null);
    if (quantity === null || saving || editing.stale) return;
    void editing.save(itemId, place.id, quantity, draft);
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
          value={draft.text}
          onChange={(e) => {
            const text = e.target.value;
            setInvalid(false);
            // Back at the number on hand, when that is the one that was seen: nothing left to save.
            const settled =
              text === String(stocked) && draft.seen === stocked && !saving && !editing.stale;
            editing.setDraft(
              itemId,
              place.id,
              settled ? undefined : { ...draft, text, savedAt: undefined },
            );
          }}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? errorId : undefined}
        />
        <Button type="submit" variant="secondary" loading={saving} disabled={editing.stale}>
          {saving ? PRODUCT.saving : PRODUCT.save}
        </Button>
      </div>
      {invalid ? (
        <p id={errorId} role="alert" className="text-caption text-status-danger-text">
          {T.quantityError}
        </p>
      ) : null}
      <p role="status" className="text-body-sm text-status-success-text">
        {editing.saved(itemId, place.id) ? PRODUCT.saved : ""}
      </p>
      {draft.now === undefined ? null : (
        <Alert variant="warning" live title={(draft.started ? T.started : T.changed).title}>
          {(draft.started ? T.started : T.changed).body(draft.now)}
        </Alert>
      )}
      <SaveProblem problem={draft.problem} />
    </form>
  );
}

/** The first stock of a product: a location the staff member may change, and a number. */
function StartCounting({
  itemId,
  locations,
  elsewhere,
  editing,
}: {
  itemId: string;
  locations: StockLocation[];
  /** Someone else started at a location while this was typed. */
  elsewhere: boolean;
  editing: Editing;
}) {
  const places = locations.filter((l) => l.editable);
  const [errors, setErrors] = useState<{ place?: boolean; quantity?: boolean }>({});
  const draft = editing.draft(itemId, FIRST) ?? { text: "0", seen: 0 };
  const saving = !!draft.saving;
  // Saved, but the stock could not be read again.
  if (draft.savedAt !== undefined && !saving) {
    return (
      <p role="status" className="text-body-sm text-status-success-text">
        {PRODUCT.saved}
      </p>
    );
  }
  if (!places.length) {
    return (
      <>
        <p className="text-body text-fg-primary">{T.noLocation}</p>
        <p className="text-body-sm text-fg-secondary">{T.noRightToStart}</p>
      </>
    );
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const quantity = parseQuantity(draft.text);
    const place = places.find((l) => l.id === draft.place);
    setErrors({ place: !place, quantity: quantity === null });
    if (!place || quantity === null || saving || editing.stale) return;
    void editing.start(itemId, place, quantity, draft);
  }

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-3">
      {elsewhere ? (
        <Alert variant="warning" live>
          {T.startedElsewhere}
        </Alert>
      ) : (
        <p className="text-body text-fg-primary">{T.noLocation}</p>
      )}
      <Select
        label={T.startAt}
        placeholder={T.chooseLocation}
        options={places.map((l) => ({ value: l.id, label: l.name }))}
        value={draft.place ?? ""}
        disabled={saving}
        onChange={(e) => {
          editing.setDraft(itemId, FIRST, { ...draft, place: e.target.value });
          setErrors((now) => ({ ...now, place: false }));
        }}
        error={errors.place ? T.chooseLocation : undefined}
      />
      <Input
        label={T.startQuantity}
        inputMode="numeric"
        className="w-40"
        value={draft.text}
        readOnly={saving}
        onChange={(e) => {
          editing.setDraft(itemId, FIRST, { ...draft, text: e.target.value });
          setErrors((now) => ({ ...now, quantity: false }));
        }}
        error={errors.quantity ? T.quantityError : undefined}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={saving} disabled={editing.stale}>
          {T.start}
        </Button>
        {elsewhere && !saving ? (
          <Button variant="secondary" onClick={() => editing.setDraft(itemId, FIRST, undefined)}>
            {T.clear}
          </Button>
        ) : null}
      </div>
      <SaveProblem problem={draft.problem} />
    </form>
  );
}
