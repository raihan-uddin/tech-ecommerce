"use client";

import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Checkbox, Modal, Toggle, cx, formatPrice } from "@technova/ui";
import { IconBolt } from "@technova/ui/icons";
import { useRouter } from "next/navigation";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { marginRefusal } from "../../lib/price.ts";
import { PROMOTIONS } from "../../lib/messages.ts";
import {
  campaignOf,
  campaignSteps,
  categoryOptions,
  checkCampaign,
  draftOfList,
  emptyCampaign,
  flashQuantity,
  isSaleForEveryone,
  changedListFields,
  editedKey,
  foreignChanges,
  listBody,
  needsFill,
  runState,
  sells,
  willSell,
  scopeBody,
  type CampaignAnswer,
  type CampaignDraft,
  type FlashProduct,
  type PriceList,
  type SentFields,
  type promotionRights,
} from "../../lib/promotions.ts";
import { isDirty } from "../../lib/ui.ts";
import {
  Stale,
  perhapsWritten,
  pricesIn,
  refused,
  versionedWriter,
  type Versioned,
} from "../../lib/versioned-write.ts";
import { ErrorState, LoadingState } from "../screen-state.tsx";
import {
  Card,
  Combobox,
  PageHeader,
  TextField,
  cardClass,
  pillClass,
  useToast,
} from "../ui/index.ts";
import { useLeaveWarning } from "../product/use-leave-warning.ts";
import { StatePill, discountText } from "./promotions-screen.tsx";
import { RadioPills } from "./radio-pills.tsx";
import { useNow } from "./use-now.ts";

const T = PROMOTIONS.editor;
type Rights = ReturnType<typeof promotionRights>;
type FlashAnswer = { flash_deal: { enabled: boolean; showing: boolean; products: FlashProduct[] } };
/** `version`: the list as read, for the server's check of a save. None: this role gets none. */
type Loaded = { list: PriceList; flash: FlashAnswer["flash_deal"] | null } & Versioned;

async function loadCampaign(id: string): Promise<Loaded> {
  const { price_list: list, version } = await adminFetch<{ price_list: PriceList } & Versioned>(
    `/admin/price-lists/${id}`,
  );
  const flash = await adminFetch<FlashAnswer>(`/admin/price-lists/${id}/flash-deal`);
  return { list, flash: flash.flash_deal, version };
}

/** A campaign: a new one (`id` null) or a saved sale price list (B02 148:955 layout). */
export function CampaignEditor({ id, rights }: { id: string | null; rights: Rights }) {
  const loaded = useQuery({
    queryKey: ["campaign", id],
    queryFn: () => loadCampaign(id!),
    enabled: id !== null,
    // Read once: a later read that fails or differs would throw away what was typed. Opened
    // again it waits for a new read, never showing the copy it remembers first.
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  if (id === null) return <Editor rights={rights} loaded={null} />;
  if (loaded.isPending) return <LoadingState />;
  if (loaded.isError) {
    const state = loaded.error instanceof ApiError ? loaded.error.state : "error";
    return <ErrorState state={state} onRetry={() => void loaded.refetch()} />;
  }
  // A key per read: the form starts again from what was saved, also when only the prices differ.
  return <Editor key={loaded.dataUpdatedAt} rights={rights} loaded={loaded.data} />;
}

type Brand = { id: string; name: string };
type Category = { id: string; name: string; parent_category_id: string | null };
type FoundProduct = { id: string; title: string; skus?: string[] };

function Editor({ rights, loaded }: { rights: Rights; loaded: Loaded | null }) {
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useToast();
  const now = useNow();
  // The list as the server has it, as far as this page knows: what it loaded, or what it read
  // again after a save that stopped part way (the form as typed is kept). Everything the save
  // compares with comes from here.
  const [server, setServer] = useState<Loaded | null>(loaded);
  // That read failed as well: the campaign's state is not known until it is read again.
  const [unknown, setUnknown] = useState(false);
  // The list as this page started it: the one it opened, or the one its first save made. A
  // first save that stops part way goes on as the edit page of that list, the form as typed.
  const [origin, setOrigin] = useState<PriceList | null>(loaded?.list ?? null);
  // Someone else changed the list: nothing more is saved over it until it is loaded again.
  // "before": found before this save wrote anything; "during": while this save was writing;
  // "unsure": theirs, or this page's own prices whose answer was lost.
  const [held, setHeld] = useState<"before" | "during" | "unsure" | null>(null);
  // What the last failed save sent, and the list it started from: a read after it (now or from
  // "Read it again") tells this page's own changes from someone else's.
  // `stale`: the server already said that someone else changed it. `known`: the last version of
  // the list that was this page's own; `refused`: nothing was written after it; `filling`: prices
  // may have been, so other prices than the known ones may be this page's.
  const pending = useRef<{
    id: string;
    before: PriceList;
    sent: SentFields;
    stale?: boolean;
    known?: string | undefined;
    refused?: boolean;
    filling?: boolean;
  } | null>(null);
  // A save of this page wrote something, or may have (its answer was lost, and it can land after
  // the list was read again): "nothing was saved" is not true any more.
  const wroteSome = useRef(false);
  // A first save's "create" that got no answer: the list may have been made, now or later. Its
  // key, in the list's metadata, finds it (issue 2429).
  const lostCreate = useRef<LostCreate | null>(null);
  const saved = server ? campaignOf(server.list) : null;
  const savedOverride = saved?.include_below_margin === true;
  const quantities = useMemo(
    () => (server?.flash?.products ?? []).map((p) => p.quantity),
    [server],
  );
  const mixed = flashQuantity(quantities).mixed;
  const initial = useMemo(
    () =>
      server
        ? draftOfList(server.list, { enabled: server.flash?.enabled ?? false, quantities })
        : emptyCampaign(),
    [server, quantities],
  );
  const [draft, setDraft] = useState<CampaignDraft>(initial);
  const [showErrors, setShowErrors] = useState(false);
  const [override, setOverride] = useState(savedOverride);
  const [reason, setReason] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  // A first save that failed half way keeps the (switched off, empty) list it made: used again.
  const [createdId, setCreatedId] = useState<string | null>(null);
  // An empty list without a campaign yet (such a first save) is a campaign still to fill: the
  // server fills an empty list. Bulk prices, a customer group's prices and lists priced by hand
  // are never campaigns here.
  const empty = server !== null && !saved && (server.flash?.products.length ?? 0) === 0;
  const madeElsewhere = server !== null && (!isSaleForEveryone(server.list) || (!saved && !empty));
  const canEdit = rights.edit && !madeElsewhere;
  // What the fill would do with products below the margin: the Owner chooses; anybody else's
  // fill leaves them out (warned in the confirmation).
  const includeBelow = rights.owner && override;
  // Switched on: a refill pauses it first.
  const wasActive = server?.list.status === "active";
  // A saved campaign that starts selling again (switched on, or an ended one given a later end)
  // is refilled: its prices are those of the preview staff confirm.
  const savedSells = server !== null && sells(server.list, now);
  const goesOn = server !== null && willSell(draft, now) && !savedSells;
  const fill = needsFill(saved, draft, rights.owner ? override : savedOverride) || goesOn;
  const losesOverride = fill && savedOverride && !rights.owner;
  // A save stopped part way: the list is no longer what the page opened with; Save finishes it.
  const unfinished =
    origin !== null && server !== null && editedKey(server.list) !== editedKey(origin);
  // Switched off by this page's save for its new prices, and not on again yet.
  const pausedHere = origin?.status === "active" && !wasActive && draft.active;
  const dirty = isDirty(initial, draft) || override !== savedOverride || unfinished;
  useLeaveWarning(dirty);

  const errors = checkCampaign(draft, T.checks);
  const shown = showErrors ? errors : {};
  const set = <K extends keyof CampaignDraft>(key: K, value: CampaignDraft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setFailure(null);
  };
  const setScope = (key: keyof CampaignDraft["scope"], value: string[]) =>
    set("scope", { ...draft.scope, [key]: value });

  // Pickers.
  const brands = useQuery({
    queryKey: ["brands", "all"],
    queryFn: () => adminFetch<{ brands: Brand[] }>("/admin/brands?limit=200"),
  });
  const categories = useQuery({
    queryKey: ["product-categories"],
    queryFn: () =>
      adminFetch<{ product_categories: Category[] }>(
        "/admin/product-categories?fields=id,name,parent_category_id&limit=1000",
      ),
  });
  const [productQuery, setProductQuery] = useState("");
  // A pick empties the box: the results stay, for the next pick and for the names on the chips.
  const onProductQuery = useCallback((text: string) => {
    if (text.trim()) setProductQuery(text);
  }, []);
  const q = useDeferredValue(productQuery.trim());
  const found = useQuery({
    queryKey: ["promo-products", q],
    queryFn: () =>
      adminFetch<{ products: FoundProduct[] }>(
        `/admin/products-overview?tab=all&limit=20&q=${encodeURIComponent(q)}`,
      ),
    enabled: q.length >= 2,
  });
  // Names of the products already chosen (a saved campaign keeps their ids only).
  const chosen = useQueries({
    queries: draft.scope.product_ids.slice(0, 50).map((pid) => ({
      queryKey: ["product-title", pid],
      queryFn: async () =>
        (await adminFetch<{ product: FoundProduct }>(`/admin/products/${pid}?fields=id,title`))
          .product,
      staleTime: Infinity,
    })),
  });
  const productOptions = useMemo(() => {
    const out = new Map<string, { value: string; label: string; meta?: string }>();
    for (const c of chosen)
      if (c.data) out.set(c.data.id, { value: c.data.id, label: c.data.title });
    for (const p of found.data?.products ?? []) {
      out.set(p.id, { value: p.id, label: p.title, ...(p.skus?.[0] ? { meta: p.skus[0] } : {}) });
    }
    return [...out.values()];
  }, [chosen, found.data]);

  // Live preview: asked again a moment after the scope or the discount stops changing.
  const scope = scopeBody(draft);
  const hasScope = !errors.scope;
  const body = scope && { ...scope, ...(includeBelow ? { include_below_margin: true } : {}) };
  const bodyKey = JSON.stringify(body);
  const [debouncedKey, setDebouncedKey] = useState(bodyKey);
  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedKey(bodyKey), 400);
    return () => window.clearTimeout(t);
  }, [bodyKey]);
  const preview = useQuery({
    queryKey: ["campaign-preview", debouncedKey],
    queryFn: () =>
      adminFetch<{ campaign: CampaignAnswer }>("/admin/price-campaigns/preview", {
        method: "POST",
        body: JSON.parse(debouncedKey) as object,
      }),
    enabled: body !== null && hasScope && debouncedKey === bodyKey,
    placeholderData: (prev) => prev,
    refetchOnWindowFocus: false,
  });
  const answer = body && hasScope ? preview.data?.campaign : undefined;
  // The save fills from what staff saw: the preview must be the one of the form as it is.
  const fresh =
    debouncedKey === bodyKey &&
    preview.isSuccess &&
    !preview.isPlaceholderData &&
    !preview.isFetching;
  const below = answer?.skipped.below_margin ?? 0;
  // Switching on, or a longer run, sells those products too (issue 2435).
  const ownerReason =
    includeBelow && reason.trim().length >= 3 ? { below_margin_reason: reason.trim() } : {};
  const reasonOk = !(includeBelow && fill) || reason.trim().length >= 3;
  // A valid form saves from a preview of itself; an invalid one may be sent to show its errors.
  const valid = !Object.keys(errors).length;
  const waitsForPreview = valid && fill && !fresh;

  // New products of a flash deal get the one quantity shown; with different ones, staff are told.
  const capsNew = draft.flash && fill && !mixed && draft.quantity.trim() !== "";
  const mixedNew = draft.flash && fill && mixed && draft.quantity === initial.quantity;
  // After a save that sent a write (answered or not): the list and its flash deal as they are.
  // A field that is neither what the page knew nor what its save sent was changed by someone
  // else, and so were prices this page did not send: the page holds (Load it again) rather than
  // save over it.
  async function readAgain() {
    if (lostCreate.current) return findMade(lostCreate.current);
    const last = pending.current;
    const id = last?.id ?? server?.list.id;
    if (!id) return;
    try {
      const fresh = await loadCampaign(id);
      // It had one before: without it nothing tells whether someone else changed the list.
      if (last?.known && !fresh.version) throw new Error("no version");
      pending.current = null;
      setUnknown(false);
      const before = last?.before ?? server?.list;
      // The page shows the campaign as it is now, also when it holds.
      setServer(fresh);
      const changed = last?.known !== undefined && last.known !== fresh.version;
      const newPrices = changed && pricesIn(last.known) !== pricesIn(fresh.version);
      if (
        last?.stale ||
        (changed && last.refused) ||
        (newPrices && !last.filling) ||
        (before && foreignChanges(before, fresh.list, last?.sent ?? {}).length)
      ) {
        return hold();
      }
      if (last && landed(fresh)) return await done(fresh.list.id);
      if (newPrices) return hold("unsure");
      // Switched off, perhaps without an answer. For its new prices: the page's own alert says so.
      // By staff: that part was saved.
      if (before?.status === "active" && fresh.list.status !== "active") {
        setFailure(draft.active ? null : T.partly);
      }
    } catch {
      setUnknown(true);
    }
  }

  /** Nothing more is saved until the campaign is loaded again; the Owner's reason is asked anew. */
  function hold(how?: "unsure") {
    const partly = wroteSome.current || unfinished || !loaded;
    setHeld(how ?? (partly ? "during" : "before"));
    setFailure(null);
    setReason("");
  }

  /**
   * Only the last answer was lost (issue 2429): the campaign read again is what the form asks for,
   * so the save went through.
   */
  function landed(fresh: Loaded) {
    const now = draftOfList(fresh.list, {
      enabled: fresh.flash?.enabled ?? false,
      quantities: (fresh.flash?.products ?? []).map((p) => p.quantity),
    });
    const included = campaignOf(fresh.list)?.include_below_margin === true;
    return !isDirty(now, draft) && (!rights.owner || included === override);
  }

  /**
   * After a "create" without an answer: the list it made, if it is there now, becomes this page's
   * list, so a retry does not make a second one (issue 2429). Not found: the create may still land,
   * so the retry looks again before it creates.
   */
  async function findMade(lost: LostCreate) {
    try {
      const made = await lookupMade(lost);
      setUnknown(false);
      if (!made) return;
      lostCreate.current = null;
      const fresh = await loadCampaign(made.id);
      setCreatedId(made.id);
      setOrigin(fresh.list);
      setServer(fresh);
    } catch {
      setUnknown(true);
    }
  }

  /** Saved: the campaign as saved, from the server (a new one at its own address). */
  async function done(id: string, warning?: string) {
    toast(
      warning
        ? { variant: "warning", message: T.savedCapCheck }
        : { variant: "success", message: T.saved },
    );
    setReason("");
    setFailure(null);
    await qc.invalidateQueries({ queryKey: ["sale-lists"] });
    if (!loaded) router.replace(`/promotions/campaigns/${id}`);
    else await qc.invalidateQueries({ queryKey: ["campaign", id] });
  }

  function loadAgain() {
    const id = server?.list.id ?? createdId;
    if (!loaded && id) router.replace(`/promotions/campaigns/${id}`);
    else if (loaded) void qc.invalidateQueries({ queryKey: ["campaign", loaded.list.id] });
  }

  /** The first save's list. Without an answer it may still be made: looked for after the failure. */
  async function createList() {
    const lost = lostCreate.current;
    // The earlier create landed after all: that list, with the form as it is now.
    const made = lost && (await lookupMade(lost));
    if (made) {
      lostCreate.current = null;
      return adminFetch<{ price_list: PriceList }>(`/admin/price-lists/${made.id}`, {
        method: "POST",
        body: listBody(draft, false),
      });
    }
    const key = lost?.key ?? crypto.randomUUID();
    const body = { ...listBody(draft, false), type: "sale", metadata: { [CREATE_KEY]: key } };
    try {
      const answer = await adminFetch<{ price_list: PriceList }>("/admin/price-lists", {
        method: "POST",
        body,
      });
      lostCreate.current = null;
      return answer;
    } catch (err) {
      // Refused (400–499 but a time-out): nothing was made.
      const refused =
        err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 408;
      if (!refused) lostCreate.current = { title: lost?.title ?? body.title, key };
      throw err;
    }
  }

  const save = useMutation({
    mutationFn: async () => {
      let id = server?.list.id ?? createdId;
      // The list this save starts from (after "create": the one it made), and what it sends.
      let before: PriceList | null = server?.list ?? null;
      const sentFields: SentFields = {};
      const mine = (field: string, value: unknown) => {
        const list = sentFields[field];
        if (list !== "*") sentFields[field] = [...(list ?? []), value];
      };
      let wrote = false;
      // A write was sent: its answer may be lost, so the list is read again after a failure.
      let sent = false;
      let switchedOff = false;
      // Saved, but the sold-out check after a step could not run (the server says so).
      let warning: string | undefined;
      const changed = changedListFields(initial, draft);
      const steps = campaignSteps({
        isNew: id === null,
        wasActive,
        active: draft.active,
        fields: Object.keys(changed).length > 0,
        fill,
        flash:
          draft.flash !== initial.flash ||
          (draft.flash && (draft.quantity !== initial.quantity || fill)),
      });
      // Changed by someone else since this page last read it: nothing is written over it. The
      // server checks that at each step, from the version read with the list; the shop's own
      // sold-out check is no change there. That of a list this save makes is read after "create".
      let write = versionedWriter(server?.version);
      let filling = false;
      // Without a version the fields staff edit are compared here, before the first step.
      if (server && !server.version && steps.length) {
        const fresh = await adminFetch<{ price_list: PriceList }>(
          `/admin/price-lists/${server.list.id}`,
        );
        if (editedKey(fresh.price_list) !== editedKey(server.list)) {
          throw new Stale();
        }
      }
      const wrote_ = () => {
        wrote = true;
      };
      try {
        for (const step of steps) {
          if (step === "create") {
            // Switched off and empty: nothing a shopper sees until the last step.
            const made = await createList();
            id = made.price_list.id;
            before = made.price_list;
            setCreatedId(id);
            setOrigin(made.price_list);
            // An empty list switched off: "could not be saved" stays true if the next step fails.
            sent = true;
            const { version } = await adminFetch<Versioned>(`/admin/price-lists/${id}`);
            write = versionedWriter(version);
          } else if (step === "fields") {
            // A running campaign is paused for its new prices (or switched off by staff); else
            // the status is left as it is.
            const pause = wasActive && (fill || !draft.active);
            for (const [k, v] of Object.entries(changed)) if (k !== "description") mine(k, v);
            if (pause) mine("status", "draft");
            sent = true;
            await write(`/admin/price-lists/${id}`, {
              ...changed,
              ...(pause ? { status: "draft" } : ownerReason),
            });
            switchedOff = pause && draft.active;
            wrote_();
          } else if (step === "fill") {
            mine("price_campaign", { ...scope, include_below_margin: includeBelow });
            sent = true;
            const from = write.known();
            filling = true;
            const filled = await write<{ warning?: string }>(`/admin/price-lists/${id}/campaign`, {
              campaign: scope,
              ...(includeBelow ? { below_margin_reason: reason.trim() } : {}),
            });
            filling = write.known() === from;
            warning = filled.warning ?? warning;
            wrote_();
          } else if (step === "flash") {
            // Quantities when staff typed one, or after a fill with one quantity for all (new
            // products get it too); caps set per product stay otherwise.
            let quantities: Record<string, number | null> | undefined;
            if (draft.flash && (draft.quantity !== initial.quantity || capsNew)) {
              const q = draft.quantity.trim() ? Number(draft.quantity.trim()) : null;
              const deal = await adminFetch<FlashAnswer>(`/admin/price-lists/${id}/flash-deal`);
              quantities = Object.fromEntries(deal.flash_deal.products.map((p) => [p.id, q]));
            }
            sentFields.flash_deal = "*";
            sentFields.flash_quantities = "*";
            sent = true;
            const flashed = await write<{ warning?: string }>(
              `/admin/price-lists/${id}/flash-deal`,
              { flash_deal: draft.flash, ...(quantities ? { quantities } : {}) },
            );
            warning = flashed.warning ?? warning;
            wrote_();
          } else {
            mine("status", "active");
            sent = true;
            await write(`/admin/price-lists/${id}`, { status: "active", ...ownerReason });
            wrote_();
          }
        }
      } catch (err) {
        if (sent && id && before) {
          const known = write.known();
          pending.current = {
            id,
            before,
            sent: sentFields,
            known,
            refused: refused(err),
            filling,
          };
        }
        throw Object.assign(err instanceof Error ? err : new Error(String(err)), {
          wrote,
          sent,
          switchedOff,
          warning,
        });
      }
      return { id: id!, warning };
    },
    onSuccess: ({ id, warning }) => done(id, warning),
    // The form stays as typed, on this page, with what went wrong.
    onError: async (
      err: Error & {
        wrote?: boolean;
        sent?: boolean;
        switchedOff?: boolean;
        warning?: string;
      },
    ) => {
      const nothing =
        !err.wrote &&
        err instanceof ApiError &&
        err.status === 400 &&
        /No product/.test(err.detail ?? "");
      if (err.wrote || perhapsWritten(err)) wroteSome.current = true;
      if (err instanceof Stale) {
        if (err.warning) toast({ variant: "warning", message: T.savedCapCheck });
        // A part was written, now or by a save before this one: the page says so, and shows the
        // campaign as it is now.
        if (server && (wroteSome.current || unfinished || !loaded)) {
          const last = pending.current ?? { id: server.list.id, before: server.list, sent: {} };
          pending.current = { ...last, stale: true };
          await readAgain();
        } else hold();
        return;
      }
      // Switched off by this save: its own alert says so, from the list as read again.
      setFailure(
        nothing
          ? T.nothing
          : err.switchedOff
            ? null
            : marginRefusal(err)
              ? err.wrote
                ? T.partlyBelowMargin
                : T.belowMargin
              : err.wrote
                ? T.partly
                : T.failed,
      );
      if (err.warning) toast({ variant: "warning", message: T.savedCapCheck });
      if (err.sent || lostCreate.current) await readAgain();
    },
  });

  function submit() {
    setShowErrors(true);
    if (Object.keys(errors).length || !reasonOk) {
      setFailure(T.fixFirst);
      return;
    }
    if (fill) setConfirming(true);
    else save.mutate();
  }

  useMadeAddress(loaded === null ? (server?.list.id ?? null) : null);
  const state = unknown ? null : server ? runState(server.list, now) : null;
  const brandOptions = (brands.data?.brands ?? []).map((b) => ({ value: b.id, label: b.name }));
  const catOptions = categoryOptions(categories.data?.product_categories ?? []);

  return (
    <main className="flex flex-col gap-4.5">
      <PageHeader
        back={{ href: "/promotions", label: T.back }}
        title={server?.list.title ?? T.newTitle}
        meta={
          state ? (
            <span className="inline-flex flex-wrap items-center gap-2">
              {T.meta.saved(PROMOTIONS.state[state])} <StatePill state={state} />
            </span>
          ) : unknown ? (
            T.meta.unknown
          ) : (
            T.meta.new
          )
        }
        actions={
          canEdit ? (
            <button
              type="button"
              onClick={submit}
              disabled={!dirty || save.isPending || waitsForPreview || unknown || held !== null}
              aria-busy={save.isPending || undefined}
              className={pillClass("primary")}
            >
              {save.isPending ? T.saving : T.save}
            </button>
          ) : undefined
        }
      />
      {madeElsewhere ? (
        <p role="note" className="rounded-xl bg-status-warning-soft px-3.5 py-2.5 text-body-sm">
          {T.notSale}
        </p>
      ) : !rights.edit ? (
        <p role="note" className="rounded-xl bg-surface-tile px-3.5 py-2.5 text-body-sm">
          {T.readOnly}
        </p>
      ) : null}
      {canEdit && dirty && waitsForPreview && !preview.isError ? (
        <p role="status" className="text-body-sm text-fg-muted">
          {T.needPreview}
        </p>
      ) : null}
      {held ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-xl bg-status-danger-soft px-3.5 py-2.5 text-body-sm text-status-danger-text"
        >
          <p>
            {held === "before"
              ? T.stale
              : (held === "during" ? T.staleDuring : T.staleUnsure)(
                  server?.list.status !== "active",
                )}
          </p>
          <button type="button" className={pillClass("secondary")} onClick={loadAgain}>
            {T.loadAgain}
          </button>
        </div>
      ) : unknown && !save.isPending ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-xl bg-status-danger-soft px-3.5 py-2.5 text-body-sm text-status-danger-text"
        >
          <p>{T.stateUnknown}</p>
          <button type="button" className={pillClass("secondary")} onClick={() => void readAgain()}>
            {T.readAgain}
          </button>
        </div>
      ) : pausedHere && !save.isPending && !failure ? (
        <p
          role="alert"
          className="rounded-xl bg-status-danger-soft px-3.5 py-2.5 text-body-sm text-status-danger-text"
        >
          {T.partlyOff}
        </p>
      ) : null}
      {failure && !held ? (
        <p
          role="alert"
          className="rounded-xl bg-status-danger-soft px-3.5 py-2.5 text-body-sm text-status-danger-text"
        >
          {failure}
        </p>
      ) : null}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <fieldset disabled={!canEdit} className="flex min-w-0 flex-1 flex-col gap-4">
          <Card title={T.basics}>
            <TextField
              label={T.name}
              helper={T.nameHelp}
              placeholder={T.namePlaceholder}
              value={draft.title}
              onValueChange={(v) => set("title", v)}
              error={shown.title}
              maxLength={120}
            />
            <Toggle
              label={T.on}
              meta={T.onHelp}
              checked={draft.active}
              onChange={(e) => set("active", e.target.checked)}
            />
            <div className="grid gap-3 md:grid-cols-2">
              <DateField
                label={T.starts}
                value={draft.starts}
                onChange={(v) => set("starts", v)}
                error={shown.starts}
              />
              <DateField
                label={T.ends}
                value={draft.ends}
                onChange={(v) => set("ends", v)}
                error={shown.ends}
              />
            </div>
            <p className="text-caption text-fg-muted">{T.datesHelp}</p>
          </Card>
          <Card title={T.scope}>
            <p className="text-body-sm text-fg-secondary">{T.scopeHelp}</p>
            <div className="grid gap-3 md:grid-cols-2">
              <Combobox
                multiple
                label={T.brands}
                placeholder={T.anyBrand}
                options={brandOptions}
                value={draft.scope.brand_ids}
                onChange={(v) => setScope("brand_ids", v)}
                recentKey="promo-brands"
                disabled={!canEdit}
              />
              <Combobox
                multiple
                label={T.categories}
                placeholder={T.anyCategory}
                options={catOptions}
                value={draft.scope.category_ids}
                onChange={(v) => setScope("category_ids", v)}
                recentKey="promo-categories"
                disabled={!canEdit}
              />
            </div>
            <Combobox
              multiple
              label={T.products}
              placeholder={T.productsPlaceholder}
              options={productOptions}
              value={draft.scope.product_ids}
              onChange={(v) => setScope("product_ids", v)}
              onQuery={onProductQuery}
              error={shown.scope}
              disabled={!canEdit}
            />
          </Card>
          <Card title={T.discount}>
            <RadioPills
              label={T.discountKind}
              value={draft.discount.type}
              options={[
                { value: "percentage", label: T.percent },
                { value: "amount", label: T.amount },
              ]}
              onChange={(type) => set("discount", { ...draft.discount, type })}
            />
            <TextField
              label={T.value(draft.discount.type)}
              inputMode="numeric"
              value={draft.discount.value}
              onValueChange={(v) => set("discount", { ...draft.discount, value: v })}
              error={shown.value}
            />
          </Card>
          <Card
            title={
              <span className="inline-flex items-center gap-2">
                <IconBolt size={18} aria-hidden className="text-brand-primary-text" />
                {T.flashTitle}
              </span>
            }
          >
            <Toggle
              label={T.flashSwitch}
              meta={T.flashHelp}
              checked={draft.flash}
              onChange={(e) => set("flash", e.target.checked)}
            />
            {draft.flash ? (
              <TextField
                label={T.quantity}
                helper={
                  mixed && draft.quantity === initial.quantity ? T.mixedQuantity : T.quantityHelp
                }
                inputMode="numeric"
                value={draft.quantity}
                onValueChange={(v) => set("quantity", v)}
                error={shown.quantity}
              />
            ) : null}
          </Card>
        </fieldset>
        <aside className="flex w-full shrink-0 flex-col gap-4 lg:sticky lg:top-(--admin-bar) lg:w-100">
          <Preview
            answer={answer}
            loading={preview.isFetching}
            failed={preview.isError}
            ready={body !== null && hasScope}
            onRetry={() => void preview.refetch()}
          />
          {savedOverride && !rights.owner ? (
            <p role="note" className={cx(cardClass, "text-body-sm text-fg-secondary")}>
              {T.overrideByOwner}
            </p>
          ) : null}
          {rights.owner && canEdit && (below > 0 || override) ? (
            <section className={cardClass} aria-label={T.override}>
              <Checkbox
                label={T.override}
                meta={T.overrideHelp}
                checked={override}
                onChange={(e) => setOverride(e.target.checked)}
              />
              {override ? (
                <TextField
                  label={T.reason}
                  placeholder={T.reasonPlaceholder}
                  value={reason}
                  onValueChange={setReason}
                  error={showErrors && !reasonOk ? T.reasonNeeded : null}
                  maxLength={500}
                />
              ) : null}
            </section>
          ) : null}
        </aside>
      </div>
      <Modal
        open={confirming}
        onClose={() => setConfirming(false)}
        title={T.confirmTitle}
        closeLabel={T.close}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              className={pillClass("secondary")}
              onClick={() => setConfirming(false)}
            >
              {T.confirmCancel}
            </button>
            <button
              type="button"
              className={pillClass("primary")}
              disabled={!answer?.products}
              onClick={() => {
                setConfirming(false);
                save.mutate();
              }}
            >
              {T.confirmSave}
            </button>
          </div>
        }
      >
        <div className="flex flex-col gap-3 text-body text-fg-primary">
          {answer && scope ? (
            <p>
              {answer.products
                ? T.confirmBody(answer.products, discountText(scope.type, scope.value))
                : T.confirmNone}
            </p>
          ) : null}
          <p className="text-body-sm text-fg-secondary">{T.confirmReplaces}</p>
          {wasActive && draft.active ? (
            <p className="text-body-sm text-fg-secondary">{T.confirmPause}</p>
          ) : null}
          {mixedNew ? (
            <p className="rounded-xl bg-status-warning-soft px-3.5 py-2.5 text-body-sm">
              {T.mixedNew}
            </p>
          ) : null}
          {!draft.active ? <p className="text-fg-secondary">{T.confirmOff}</p> : null}
          {losesOverride ? (
            <p className="rounded-xl bg-status-warning-soft px-3.5 py-2.5 text-body-sm">
              {T.overrideLost}
            </p>
          ) : null}
        </div>
      </Modal>
    </main>
  );
}

/**
 * A first save that stopped part way made a list: the address becomes that list's, so a reload
 * or a shared link opens it (issue 2429). The page itself stays, with the form as typed.
 */
/** The key a first save puts in its list's metadata, to find it when the answer is lost. */
const CREATE_KEY = "create_key";
type LostCreate = { title: string; key: string };

/** The list a lost create made: only one with its key, still switched off and without prices. */
async function lookupMade(lost: LostCreate): Promise<PriceList | null> {
  const { price_lists } = await adminFetch<{ price_lists: PriceList[] }>(
    `/admin/price-lists?q=${encodeURIComponent(lost.title)}&limit=50`,
  );
  return (
    price_lists.find(
      (l) =>
        l.metadata?.[CREATE_KEY] === lost.key &&
        l.title === lost.title &&
        l.type === "sale" &&
        l.status === "draft" &&
        !campaignOf(l),
    ) ?? null
  );
}

function useMadeAddress(id: string | null) {
  useEffect(() => {
    if (id) window.history.replaceState(null, "", `/promotions/campaigns/${id}`);
  }, [id]);
}

function DateField({
  label,
  value,
  onChange,
  error,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string | undefined;
}) {
  return (
    <TextField
      label={label}
      type="datetime-local"
      // A saved time with seconds (23:59:59) keeps them.
      step={value.length > 16 ? 1 : 60}
      value={value}
      onValueChange={onChange}
      error={error ?? null}
    />
  );
}

function Preview({
  answer,
  loading,
  failed,
  ready,
  onRetry,
}: {
  answer: CampaignAnswer | undefined;
  loading: boolean;
  failed: boolean;
  ready: boolean;
  onRetry: () => void;
}) {
  const skips = answer
    ? (Object.entries(answer.skipped) as [keyof CampaignAnswer["skipped"], number][]).filter(
        ([, n]) => n > 0,
      )
    : [];
  return (
    <section
      className={cardClass}
      aria-labelledby="campaign-preview"
      aria-busy={loading || undefined}
    >
      <div className="flex flex-col gap-0.5">
        <h2 id="campaign-preview" className="text-body-lg font-bold text-fg-primary">
          {T.preview}
        </h2>
        <p className="text-caption text-fg-muted">{T.previewHelp}</p>
      </div>
      <div role="status" className="flex flex-col gap-3">
        {!ready ? (
          <p className="text-body-sm text-fg-muted">{T.previewEmpty}</p>
        ) : failed && !loading ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-body-sm text-status-danger-text">{T.previewFailed}</p>
            <button type="button" className={pillClass("secondary")} onClick={onRetry}>
              {T.retry}
            </button>
          </div>
        ) : !answer ? (
          <p className="text-body-sm text-fg-muted">{T.previewLoading}</p>
        ) : (
          <>
            <p className="rounded-xl bg-status-success-soft p-3 text-body font-bold text-status-success-text">
              {T.willSell(answer.products)}
            </p>
            {answer.lowest_margin_pct !== undefined ? (
              <p className="flex justify-between text-body-sm">
                <span className="text-fg-secondary">{T.lowestMargin}</span>
                <span className="font-bold text-fg-primary">
                  {answer.lowest_margin_pct === null ? "–" : `${answer.lowest_margin_pct}%`}
                  {answer.not_checked ? (
                    <span className="ml-2 font-normal text-fg-muted">
                      {T.notChecked(answer.not_checked)}
                    </span>
                  ) : null}
                </span>
              </p>
            ) : null}
            {answer.lines.length ? (
              <ul className="flex max-h-80 flex-col gap-2 overflow-y-auto" aria-label={T.preview}>
                {answer.lines.map((l) => (
                  <li key={l.variant_id} className="flex items-baseline gap-2 text-body-sm">
                    <span className="min-w-0 flex-1 truncate text-fg-primary">{l.title}</span>
                    <s className="shrink-0 text-fg-muted">{formatPrice(l.price)}</s>
                    <span className="shrink-0 font-bold text-fg-primary">
                      {formatPrice(l.sale)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            {answer.lines_cut ? (
              <p className="text-caption text-fg-muted">{T.linesCut(answer.lines.length)}</p>
            ) : null}
            {skips.length ? (
              <ul className="flex flex-col gap-1 rounded-xl bg-status-warning-soft p-3 text-body-sm text-fg-primary">
                {skips.map(([reason, n]) => (
                  <li key={reason}>{T.skipped[reason](n)}</li>
                ))}
              </ul>
            ) : null}
            {answer.below_margin_products?.length ? (
              <div className="flex flex-col gap-1">
                <p className="text-caption font-semibold text-fg-secondary">{T.belowNames}</p>
                <ul className="flex flex-col gap-0.5 text-body-sm text-fg-primary">
                  {answer.below_margin_products.map((p) => (
                    <li key={p.product_id}>{p.title}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}
