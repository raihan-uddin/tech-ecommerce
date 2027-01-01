"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Select, Toggle } from "@technova/ui";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { PROMOTIONS } from "../../lib/messages.ts";
import {
  campaignIdentifier,
  checkCoupon,
  couponChangedElsewhere,
  couponState,
  draftOfCoupon,
  emptyCoupon,
  fromDhakaInput,
  isCodeTaken,
  isSimpleCoupon,
  minimumBatch,
  minimumOf,
  newCouponBody,
  type CouponDraft,
  type Promotion,
} from "../../lib/promotions.ts";
import { isDirty } from "../../lib/ui.ts";
import { useLeaveWarning } from "../product/use-leave-warning.ts";
import { dropTyped, keepTyped, takeTyped } from "./typed-coupon.ts";
import { ErrorState, LoadingState } from "../screen-state.tsx";
import { Card, PageHeader, TextField, pillClass, useToast } from "../ui/index.ts";
import { StatePill } from "./promotions-screen.tsx";
import { RadioPills } from "./radio-pills.tsx";
import { useNow } from "./use-now.ts";

const T = PROMOTIONS.coupon;
/** The shop's currency (apps/backend/src/lib/seed-store.ts). */
const CURRENCY = "bdt";

/** A coupon (staff guide chapter 6): a new one (`id` null) or a saved promotion. Owner only. */
export function CouponEditor({ id }: { id: string | null }) {
  const loaded = useQuery({
    queryKey: ["coupon", id],
    queryFn: async () =>
      (await adminFetch<{ promotion: Promotion }>(`/admin/promotions/${id}`)).promotion,
    enabled: id !== null,
    // Read once: a later read that fails or differs would throw away what was typed. Opened
    // again it waits for a new read, never showing the copy it remembers first.
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  if (id === null) return <Editor saved={null} />;
  if (loaded.isPending) return <LoadingState />;
  if (loaded.isError) {
    const state = loaded.error instanceof ApiError ? loaded.error.state : "error";
    return <ErrorState state={state} onRetry={() => void loaded.refetch()} />;
  }
  return <Editor key={JSON.stringify(loaded.data)} saved={loaded.data} />;
}

/** Where a save stopped: making the coupon, changing it, or switching it on or off. */
type Stage = "create" | "change" | "status";

/** What went wrong, in words for the person; `below` offers "Switch on anyway". */
type Failure = { text: string; below?: boolean };

/** Someone else changed the coupon after this page read it: nothing (more) was sent. */
class Stale extends Error {}

/** Medusa's answer, with the coupon's version then (apps/backend/src/lib/record-version.ts). */
type Versioned = { version?: string };

/**
 * The writes of one save: each says from which version it starts, and the answer has the next one.
 * Refused by the server when someone else changed the coupon in between: `Stale`.
 */
function couponWriter(version: string | undefined) {
  return async <T,>(path: `/admin/${string}`, body: Record<string, unknown>): Promise<T> => {
    try {
      const answer = await adminFetch<T & Versioned>(path, {
        method: "POST",
        body: { ...body, ...(version ? { expected_version: version } : {}) },
      });
      version = answer.version;
      return answer;
    } catch (err) {
      if (err instanceof ApiError && err.code === "promotion_changed") throw new Stale();
      throw err;
    }
  };
}

function Editor({ saved }: { saved: Promotion | null }) {
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useToast();
  const now = useNow();
  const initial = useMemo(() => (saved ? draftOfCoupon(saved) : emptyCoupon()), [saved]);
  // A new coupon whose later step failed comes here saved, with `?failed=below|partly`, and the
  // form as it was typed (kept for this page only).
  const failedBefore = useSearchParams().get("failed");
  const [draft, setDraft] = useState<CouponDraft>(() =>
    saved && failedBefore ? (takeTyped(saved.id) ?? initial) : initial,
  );
  const [showErrors, setShowErrors] = useState(false);
  useEffect(() => {
    if (saved) dropTyped(saved.id);
  }, [saved]);
  // The address lost `?failed=` (a good save, or loaded again): what it said is no longer true.
  useEffect(() => {
    if (!failedBefore) setFailure(null);
  }, [failedBefore]);
  const [failure, setFailure] = useState<Failure | null>(
    // Only while it is still off: a reload after "Switch on anyway" must not say it again.
    saved && failedBefore === "below" && saved.status !== "active"
      ? { text: T.belowMargin, below: true }
      : saved && failedBefore === "partly"
        ? { text: T.partly }
        : null,
  );
  const [reason, setReason] = useState("");
  // Someone else changed the coupon: nothing is saved over it until it is loaded again. What the
  // page says: before this save wrote anything, or after a part of it.
  const [held, setHeld] = useState<string | null>(null);
  // The forms this page sent since it read the coupon: a save that stopped part way left some of
  // their values on the server, and those are not someone else's.
  const sent = useRef<CouponDraft[]>([]);
  // A save since then stopped after it wrote something: "nothing was saved" is not true any more.
  const wroteSome = useRef(saved !== null && failedBefore !== null);
  // The campaign for the dates that such a save made and did not link: the next one takes it.
  const unlinked = useRef<DatesCampaign | null>(null);
  const simple = !saved || isSimpleCoupon(saved);
  // The dates live in a Medusa campaign: changed here only when this coupon is its only one.
  const campaignId = saved?.campaign?.id ?? null;
  const sharing = useQuery({
    queryKey: ["coupon-campaign", campaignId],
    queryFn: () =>
      adminFetch<{ campaign: { id: string; promotions?: { id: string }[] | null } }>(
        `/admin/campaigns/${campaignId}?fields=id,promotions.id`,
      ),
    enabled: campaignId !== null,
  });
  const datesLocked =
    campaignId !== null &&
    (!sharing.isSuccess || (sharing.data.campaign.promotions ?? []).length > 1);
  const datesNote = !datesLocked
    ? T.datesHelp
    : sharing.isError
      ? T.sharedCheckFailed
      : sharing.isSuccess
        ? T.sharedDates
        : PROMOTIONS.editor.loadingDates;
  const dirty = isDirty(initial, draft);
  useLeaveWarning(dirty);
  const errors = checkCoupon(draft, T.checks);
  const shown = showErrors ? errors : {};
  const set = <K extends keyof CouponDraft>(key: K, value: CouponDraft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setFailure(null);
  };

  const done = async (id: string) => {
    wroteSome.current = false;
    toast({ variant: "success", message: T.saved });
    await qc.invalidateQueries({ queryKey: ["coupons"] });
    // A new coupon's page, or this one without `?failed=` (what it said is no longer true):
    // the address changes before the coupon is loaded again.
    if (!saved || failedBefore) router.replace(`/promotions/coupons/${id}`);
    setFailure(null);
    if (saved) await qc.invalidateQueries({ queryKey: ["coupon", id] });
  };

  /** The coupon as it is now; throws `Stale` when someone else changed it since this page read it. */
  async function readUnchanged(was: Promotion) {
    const { promotion, version } = await adminFetch<{ promotion: Promotion } & Versioned>(
      `/admin/promotions/${was.id}`,
    );
    if (couponChangedElsewhere(was, promotion, sent.current)) throw new Stale();
    return { promotion, write: couponWriter(version) };
  }

  function hold() {
    setHeld(wroteSome.current ? T.stalePartly : T.stale);
    setFailure(null);
  }

  async function loadAgain() {
    if (failedBefore) router.replace(`/promotions/coupons/${saved!.id}`);
    await qc.invalidateQueries({ queryKey: ["coupon", saved!.id] });
    wroteSome.current = false;
    // Changed back meanwhile: the same coupon, so this form stays and may save again.
    setHeld(null);
  }

  const save = useMutation({
    mutationFn: async (): Promise<string> => {
      // From the coupon as it is now: a save before this one may have stopped part way.
      const now = saved && (await readUnchanged(saved));
      let promotion = now?.promotion ?? null;
      // A new coupon is nobody else's yet.
      const write = now?.write ?? couponWriter(undefined);
      if (saved) sent.current.push(draft);
      let stage: Stage = saved ? "change" : "create";
      let wrote = false;
      const setStatus = async () => {
        stage = "status";
        await write(`/admin/promotions/${promotion!.id}`, { status: draft.status });
        wrote = true;
      };
      const statusChanges = draft.status !== (promotion?.status ?? "draft");
      // Switching off goes first: a coupon being stopped never runs with the new values.
      const offFirst = promotion?.status === "active" && draft.status !== "active";
      try {
        if (offFirst) await setStatus();
        const batch = minimumBatch(promotion, draft.minimum);
        const writeMinimum = async () => {
          if (batch) await write(`/admin/promotions/${promotion!.id}/rules/batch`, batch);
        };
        if (!promotion) {
          // Made as a draft first: switching on is the last step, where the margin check answers.
          const made = await adminFetch<{ promotion: Promotion }>("/admin/promotions", {
            method: "POST",
            body: { ...newCouponBody(draft, CURRENCY), status: "draft" },
          });
          promotion = made.promotion;
          stage = "change";
          wrote = true;
          await writeMinimum();
        } else {
          // A stricter minimum goes first, so a bigger discount never meets the old minimum.
          const before = minimumOf(promotion);
          const after = draft.minimum.trim() ? Number(draft.minimum.trim()) : null;
          const stricter = after !== null && (before === null || after > before);
          if (stricter) {
            await writeMinimum();
            wrote = true;
          }
          await write(`/admin/promotions/${promotion.id}`, {
            code: draft.code.trim(),
            application_method: {
              type: draft.type,
              value: Number(draft.value),
              currency_code: CURRENCY,
            },
            metadata: { ...(promotion.metadata ?? {}), show_on_offers: draft.offersPage },
          });
          wrote = true;
          if (!stricter) await writeMinimum();
          if (!datesLocked) await saveDates(promotion, draft, write, unlinked);
        }
        if (statusChanges && !offFirst) await setStatus();
        return promotion.id;
      } catch (err) {
        throw Object.assign(err instanceof Error ? err : new Error(String(err)), {
          savedId: promotion?.id,
          stage,
          wrote,
        });
      }
    },
    onSuccess: done,
    onError: (err: Error & { savedId?: string; stage?: Stage; wrote?: boolean }) => {
      if (err.wrote) wroteSome.current = true;
      if (err instanceof Stale) return hold();
      const taken = err instanceof ApiError && isCodeTaken(err.detail);
      const refused = err instanceof ApiError && err.code === "below_margin";
      const { stage, wrote } = err as { stage?: Stage; wrote?: boolean };
      const below = refused && stage === "status";
      // A new coupon that exists already: its own page, saying what went wrong.
      if (!saved && err.savedId) {
        keepTyped(err.savedId, draft);
        router.replace(`/promotions/coupons/${err.savedId}?failed=${below ? "below" : "partly"}`);
        return;
      }
      setFailure(
        taken
          ? { text: T.taken }
          : below
            ? { text: T.belowMargin, below: true }
            : refused
              ? { text: wrote ? `${T.partly} ${T.belowMarginEdit}` : T.belowMarginEdit }
              : { text: wrote ? T.partly : T.failed },
      );
    },
  });

  const anyway = useMutation({
    mutationFn: async () => {
      const { write } = await readUnchanged(saved!);
      sent.current.push({ ...draft, status: "active" });
      await write(`/admin/promotions/${saved!.id}/activate`, { reason: reason.trim() });
    },
    onSuccess: () => done(saved!.id),
    onError: (err) => (err instanceof Stale ? hold() : setFailure({ text: T.failed, below: true })),
  });

  function submit() {
    setShowErrors(true);
    if (Object.keys(errors).length) {
      setFailure({ text: PROMOTIONS.editor.fixFirst });
      return;
    }
    save.mutate();
  }

  const state = saved ? couponState(saved, now) : null;
  return (
    <main className="flex flex-col gap-4.5">
      <PageHeader
        back={{ href: "/promotions?tab=coupons", label: PROMOTIONS.editor.back }}
        title={saved ? <span className="font-mono">{saved.code}</span> : T.newTitle}
        meta={
          state ? (
            <span className="inline-flex flex-wrap items-center gap-2">
              {T.meta.saved(PROMOTIONS.state[state])} <StatePill state={state} />
            </span>
          ) : (
            T.meta.new
          )
        }
        actions={
          simple ? (
            <button
              type="button"
              onClick={submit}
              disabled={!dirty || save.isPending || held !== null}
              aria-busy={save.isPending || undefined}
              className={pillClass("primary")}
            >
              {save.isPending ? PROMOTIONS.editor.saving : T.save}
            </button>
          ) : undefined
        }
      />
      {!simple ? (
        <p role="note" className="rounded-xl bg-status-warning-soft px-3.5 py-2.5 text-body-sm">
          {T.otherKind}
        </p>
      ) : null}
      {held ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-xl bg-status-danger-soft px-3.5 py-2.5 text-body-sm text-status-danger-text"
        >
          <p>{held}</p>
          <button type="button" className={pillClass("secondary")} onClick={() => void loadAgain()}>
            {PROMOTIONS.editor.loadAgain}
          </button>
        </div>
      ) : null}
      {failure && !held ? (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl bg-status-danger-soft px-3.5 py-2.5 text-body-sm text-status-danger-text"
        >
          <p>{failure.text}</p>
          {failure.below && saved ? (
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-60 flex-1">
                <TextField
                  label={T.anywayReason}
                  value={reason}
                  onValueChange={setReason}
                  maxLength={500}
                />
              </div>
              <button
                type="button"
                className={pillClass("secondary")}
                disabled={reason.trim().length < 3 || anyway.isPending}
                onClick={() => anyway.mutate()}
              >
                {T.anyway}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
      <fieldset disabled={!simple} className="grid min-w-0 gap-4 lg:grid-cols-2 lg:items-start">
        <Card title={T.code}>
          <TextField
            label={T.code}
            hideLabel
            helper={T.codeHelp}
            value={draft.code}
            onValueChange={(v) => set("code", v.toUpperCase().replace(/\s/g, ""))}
            error={shown.code}
            maxLength={30}
            autoCapitalize="characters"
            className="font-mono"
          />
          <RadioPills
            label={T.kind}
            value={draft.type}
            options={[
              { value: "percentage", label: T.percent },
              { value: "fixed", label: T.amount },
            ]}
            onChange={(type) => set("type", type)}
          />
          <TextField
            label={T.value(draft.type)}
            inputMode="numeric"
            value={draft.value}
            onValueChange={(v) => set("value", v)}
            error={shown.value}
          />
          <TextField
            label={T.minimum}
            helper={T.minimumHelp}
            inputMode="numeric"
            value={draft.minimum}
            onValueChange={(v) => set("minimum", v)}
            error={shown.minimum}
          />
          <p className="text-caption text-fg-muted">{T.noLimit}</p>
        </Card>
        <Card title={T.status}>
          <fieldset disabled={datesLocked} className="grid min-w-0 gap-3 md:grid-cols-2">
            {(["starts", "ends"] as const).map((k) => (
              <TextField
                key={k}
                label={T[k]}
                type="datetime-local"
                // A saved time with seconds (23:59:59) keeps them.
                step={draft[k].length > 16 ? 1 : 60}
                value={draft[k]}
                onValueChange={(v) => set(k, v)}
                error={shown[k]}
              />
            ))}
          </fieldset>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-caption text-fg-muted">{datesNote}</p>
            {sharing.isError ? (
              <button
                type="button"
                className={pillClass("secondary")}
                onClick={() => void sharing.refetch()}
              >
                {PROMOTIONS.editor.retry}
              </button>
            ) : null}
          </div>
          <Select
            label={T.status}
            helper={T.statusHelp}
            value={draft.status}
            onChange={(e) => set("status", e.target.value as CouponDraft["status"])}
            options={(["draft", "active", "inactive"] as const).map((s) => ({
              value: s,
              label: T.statuses[s],
            }))}
          />
          <Toggle
            label={T.offersPage}
            meta={T.offersHelp}
            checked={draft.offersPage}
            onChange={(e) => set("offersPage", e.target.checked)}
          />
        </Card>
      </fieldset>
    </main>
  );
}

type DatesCampaign = { id: string; starts_at: string | null; ends_at: string | null };

/** The coupon's dates live in its Medusa campaign: changed there, or a campaign made for them. */
async function saveDates(
  promotion: Promotion,
  draft: CouponDraft,
  write: ReturnType<typeof couponWriter>,
  unlinked: { current: DatesCampaign | null },
) {
  const starts_at = draft.starts ? fromDhakaInput(draft.starts) : null;
  const ends_at = draft.ends ? fromDhakaInput(draft.ends) : null;
  const campaign = promotion.campaign;
  if (campaign) {
    if ((campaign.starts_at ?? null) === starts_at && (campaign.ends_at ?? null) === ends_at)
      return;
    await write(`/admin/campaigns/${campaign.id}`, { starts_at, ends_at });
    return;
  }
  if (!starts_at && !ends_at) return;
  const left = unlinked.current;
  if (left?.starts_at !== starts_at || left.ends_at !== ends_at) {
    const made = await adminFetch<{ campaign: { id: string } }>("/admin/campaigns", {
      method: "POST",
      body: {
        name: draft.code.trim(),
        campaign_identifier: campaignIdentifier(draft.code),
        starts_at,
        ends_at,
      },
    });
    unlinked.current = { id: made.campaign.id, starts_at, ends_at };
  }
  await write(`/admin/promotions/${promotion.id}`, { campaign_id: unlinked.current!.id });
  unlinked.current = null;
}
