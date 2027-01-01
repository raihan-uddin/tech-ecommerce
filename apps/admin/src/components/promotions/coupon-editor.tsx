"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Select, Toggle, cx } from "@technova/ui";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { adminFetch } from "../../lib/admin-fetch.ts";
import { ApiError } from "../../lib/api-state.ts";
import { PROMOTIONS } from "../../lib/messages.ts";
import {
  campaignIdentifier,
  checkCoupon,
  couponState,
  draftOfCoupon,
  emptyCoupon,
  fromDhakaInput,
  isSimpleCoupon,
  minimumBatch,
  newCouponBody,
  type CouponDraft,
  type Promotion,
} from "../../lib/promotions.ts";
import { isDirty } from "../../lib/ui.ts";
import { useLeaveWarning } from "../product/use-leave-warning.ts";
import { ErrorState, LoadingState } from "../screen-state.tsx";
import { Card, PageHeader, TextField, pillClass, useToast } from "../ui/index.ts";
import { StatePill } from "./promotions-screen.tsx";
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
    refetchOnWindowFocus: false,
  });
  if (id === null) return <Editor saved={null} />;
  if (loaded.isPending) return <LoadingState />;
  if (loaded.isError) {
    const state = loaded.error instanceof ApiError ? loaded.error.state : "error";
    return <ErrorState state={state} onRetry={() => void loaded.refetch()} />;
  }
  return <Editor key={JSON.stringify(loaded.data)} saved={loaded.data} />;
}

/** What went wrong, in words for the person; `below` offers "Switch on anyway". */
type Failure = { text: string; below?: boolean };

function Editor({ saved }: { saved: Promotion | null }) {
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useToast();
  const now = useNow();
  const initial = useMemo(() => (saved ? draftOfCoupon(saved) : emptyCoupon()), [saved]);
  const [draft, setDraft] = useState<CouponDraft>(initial);
  const [showErrors, setShowErrors] = useState(false);
  // A new coupon refused at switch-on comes here saved as a draft, with `?below=1`.
  const cameBelow = useSearchParams().get("below") === "1";
  const [failure, setFailure] = useState<Failure | null>(
    cameBelow && saved ? { text: T.belowMargin, below: true } : null,
  );
  const [reason, setReason] = useState("");
  const simple = !saved || isSimpleCoupon(saved);
  const dirty = isDirty(initial, draft);
  useLeaveWarning(dirty);
  const errors = checkCoupon(draft, T.checks);
  const shown = showErrors ? errors : {};
  const set = <K extends keyof CouponDraft>(key: K, value: CouponDraft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setFailure(null);
  };

  const done = async (id: string) => {
    toast({ variant: "success", message: T.saved });
    await qc.invalidateQueries({ queryKey: ["coupons"] });
    if (!saved) router.replace(`/promotions/coupons/${id}`);
    else await qc.invalidateQueries({ queryKey: ["coupon", id] });
  };

  const save = useMutation({
    mutationFn: async (): Promise<string> => {
      let promotion = saved;
      if (!promotion) {
        // Made as a draft first: switching on is the last step, where the margin check answers.
        const made = await adminFetch<{ promotion: Promotion }>("/admin/promotions", {
          method: "POST",
          body: { ...newCouponBody(draft, CURRENCY), status: "draft" },
        });
        promotion = made.promotion;
      } else {
        await adminFetch(`/admin/promotions/${promotion.id}`, {
          method: "POST",
          body: {
            code: draft.code.trim(),
            application_method: {
              type: draft.type,
              value: Number(draft.value),
              currency_code: CURRENCY,
            },
            metadata: { ...(promotion.metadata ?? {}), show_on_offers: draft.offersPage },
          },
        });
        await saveDates(promotion, draft);
      }
      const batch = minimumBatch(saved, draft.minimum);
      if (batch) {
        await adminFetch(`/admin/promotions/${promotion.id}/rules/batch`, {
          method: "POST",
          body: batch,
        });
      }
      if (draft.status !== (saved?.status ?? "draft")) {
        try {
          await adminFetch(`/admin/promotions/${promotion.id}`, {
            method: "POST",
            body: { status: draft.status },
          });
        } catch (err) {
          throw Object.assign(err instanceof Error ? err : new Error(String(err)), {
            savedId: promotion.id,
          });
        }
      }
      return promotion.id;
    },
    onSuccess: done,
    onError: (err: Error & { savedId?: string }) => {
      if (err instanceof ApiError && err.status === 409 && "savedId" in err) {
        setFailure({ text: T.belowMargin, below: true });
      } else if (
        err instanceof ApiError &&
        err.status === 400 &&
        /exist|unique/i.test(err.detail ?? "")
      ) {
        setFailure({ text: T.taken });
      } else setFailure({ text: T.failed });
      const below = err instanceof ApiError && err.status === 409;
      if (err.savedId && !saved) {
        router.replace(`/promotions/coupons/${err.savedId}${below ? "?below=1" : ""}`);
      }
    },
  });

  const anyway = useMutation({
    mutationFn: () =>
      adminFetch(`/admin/promotions/${saved!.id}/activate`, {
        method: "POST",
        body: { reason: reason.trim() },
      }),
    onSuccess: () => done(saved!.id),
    onError: () => setFailure({ text: T.failed, below: true }),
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
              disabled={!dirty || save.isPending}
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
      {failure ? (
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
          <div role="radiogroup" aria-label={T.kind} className="flex flex-wrap gap-2">
            {(["percentage", "fixed"] as const).map((type) => (
              <button
                key={type}
                type="button"
                role="radio"
                aria-checked={draft.type === type}
                onClick={() => set("type", type)}
                className={cx(
                  "rounded-full px-3.5 py-1.5 text-body-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
                  draft.type === type
                    ? "bg-brand-primary text-brand-on-primary"
                    : "border border-line-default bg-surface-card text-fg-primary",
                )}
              >
                {type === "percentage" ? T.percent : T.amount}
              </button>
            ))}
          </div>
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
          <div className="grid gap-3 md:grid-cols-2">
            <TextField
              label={T.starts}
              type="datetime-local"
              value={draft.starts}
              onValueChange={(v) => set("starts", v)}
              error={shown.starts}
            />
            <TextField
              label={T.ends}
              type="datetime-local"
              value={draft.ends}
              onValueChange={(v) => set("ends", v)}
              error={shown.ends}
            />
          </div>
          <p className="text-caption text-fg-muted">{T.datesHelp}</p>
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

/** The coupon's dates live in its Medusa campaign: changed there, or a campaign made for them. */
async function saveDates(promotion: Promotion, draft: CouponDraft) {
  const starts_at = draft.starts ? fromDhakaInput(draft.starts) : null;
  const ends_at = draft.ends ? fromDhakaInput(draft.ends) : null;
  const campaign = promotion.campaign;
  if (campaign) {
    if ((campaign.starts_at ?? null) === starts_at && (campaign.ends_at ?? null) === ends_at)
      return;
    await adminFetch(`/admin/campaigns/${campaign.id}`, {
      method: "POST",
      body: { starts_at, ends_at },
    });
    return;
  }
  if (!starts_at && !ends_at) return;
  const made = await adminFetch<{ campaign: { id: string } }>("/admin/campaigns", {
    method: "POST",
    body: {
      name: draft.code.trim(),
      campaign_identifier: campaignIdentifier(draft.code),
      starts_at,
      ends_at,
    },
  });
  await adminFetch(`/admin/promotions/${promotion.id}`, {
    method: "POST",
    body: { campaign_id: made.campaign.id },
  });
}
