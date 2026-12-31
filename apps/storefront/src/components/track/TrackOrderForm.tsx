"use client";

import { Alert, Button, Input, PhoneInput, Radio } from "@technova/ui";
import { IconTruck } from "@technova/ui/icons";
import { useLocale, useTranslations } from "next-intl";
import { startTransition, useActionState, useState, type FormEvent } from "react";
import { cancelGuestOrder, lookupOrder, type LookupState } from "../../lib/actions/track.ts";
import { keepTyped, safeAction } from "../../lib/safe-action.ts";
import {
  etaDate,
  orderReturns,
  parseLookup,
  timeline,
  trackingStatus,
  TRACKING_NUMBER_MAX,
  type LookupBy,
  type LookupErrors,
} from "../../lib/orders.ts";
import { CancelOrder } from "../account/CancelOrder.tsx";
import { OrderStatusBadge } from "../account/OrderStatusBadge.tsx";
import { GuestStepper } from "./GuestStepper.tsx";
import { ExchangeStates } from "./ExchangeStates.tsx";
import { ReturnStates } from "./ReturnStates.tsx";
import { Turnstile } from "../Turnstile.tsx";

// Guest order lookup (#710, Figma 252:51403), by order number or by a parcel's courier tracking
// number (issue 1619; the switch is not in the Figma frame yet). The page stays static: the answer lives only in
// this component's state. Needs the "track" messages and the "account" messages in
// TRACKING_MESSAGE_KEYS, the "returnRequest" ones in RETURN_STATE_MESSAGE_KEYS (lib/orders.ts) and
// "cancelOrder" (issue 1554) in a NextIntlClientProvider.

const link =
  "rounded-xs font-semibold text-brand-primary-text underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * `hotline` (the shop's phone from the business settings) and `contactHref` (the contact page) are
 * for the return line of a delivered order.
 */
export function TrackOrderForm({
  hotline,
  contactHref,
}: {
  hotline?: string;
  contactHref: string;
}) {
  const t = useTranslations("track");
  const tAccount = useTranslations("account");
  const tBot = useTranslations("turnstile");
  const locale = useLocale();
  const [state, dispatch, pending] = useActionState<LookupState, FormData>(
    safeAction(lookupOrder, () => ({ status: "error" }), keepTyped),
    {
      status: "idle",
    },
  );
  const [local, setLocal] = useState<LookupErrors | null>(null);
  const [by, setBy] = useState<LookupBy>("order");
  const choose = (next: LookupBy) => {
    setBy(next);
    setLocal(null);
  };
  // The lookup answer the guest cancelled (issue 1554): it then reads as cancelled.
  const [cancelledIn, setCancelledIn] = useState<LookupState | null>(null);
  // onSubmit as well as the form action: React clears the fields after a plain form action.
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pending) return;
    const form = e.currentTarget;
    const fd = new FormData(form);
    const parsed = parseLookup(fd);
    if (!parsed.ok) {
      setLocal(parsed.errors);
      const first = Object.keys(parsed.errors)[0];
      form.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      return;
    }
    setLocal(null);
    startTransition(() => dispatch(fd));
  };
  const errors = local ?? (state.status === "invalid" ? state.errors : {});
  const notFound = !local && state.status === "notFound";
  const failure =
    !local && state.status === "rate"
      ? t("rate", { minutes: String(state.minutes) })
      : !local && state.status === "error"
        ? t("error")
        : !local && state.status === "bot"
          ? tBot("failed")
          : null;
  const found = state.status === "found" && !local ? state.order : null;
  const cancelled = !!found && cancelledIn === state;
  const order = found && cancelled ? { ...found, status: "canceled" as const } : found;
  const status = order ? trackingStatus(order) : null;

  return (
    <div className="flex w-full max-w-track flex-col gap-6">
      <section
        data-testid="track-card"
        className="flex w-full flex-col items-center rounded-card border border-line-default bg-surface-card px-5 py-8 shadow-card md:px-8 md:py-10"
      >
        <IconTruck size={26} className="text-brand-primary" />
        <h1 className="mt-4 text-center text-h1 text-fg-primary">{t("title")}</h1>
        <p className="mt-3 text-center text-body-lg text-fg-secondary">{t("intro")}</p>
        <form
          id="track-form"
          action={dispatch}
          onSubmit={onSubmit}
          noValidate
          className="mt-6 flex w-full flex-col gap-4"
        >
          <fieldset>
            <legend className="text-body font-medium text-fg-primary">{t("findBy")}</legend>
            <div className="mt-1.5 flex flex-wrap gap-x-6">
              <Radio
                name="by"
                value="order"
                label={t("byOrder")}
                checked={by === "order"}
                onChange={() => choose("order")}
              />
              <Radio
                name="by"
                value="tracking"
                label={t("byTracking")}
                checked={by === "tracking"}
                onChange={() => choose("tracking")}
              />
            </div>
          </fieldset>
          <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2">
            {by === "tracking" ? (
              <Input
                key="tracking_number"
                label={t("trackingNumber")}
                name="tracking_number"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                maxLength={TRACKING_NUMBER_MAX}
                helper={t("trackingNumberHelp")}
                required
                error={
                  errors.tracking_number
                    ? t(
                        errors.tracking_number === "required"
                          ? "required"
                          : "trackingNumberInvalid",
                      )
                    : undefined
                }
              />
            ) : (
              <Input
                key="display_id"
                label={t("orderNumber")}
                name="display_id"
                inputMode="numeric"
                autoComplete="off"
                maxLength={12}
                placeholder={t("orderIdPlaceholder")}
                helper={t("orderNumberHelp")}
                required
                error={
                  errors.display_id
                    ? t(errors.display_id === "required" ? "required" : "orderNumberInvalid")
                    : undefined
                }
              />
            )}
            <PhoneInput
              label={t("phone")}
              name="phone"
              placeholder={t("phonePlaceholder")}
              required
              invalidMessage={t("phoneInvalid")}
              error={
                errors.phone
                  ? t(errors.phone === "required" ? "required" : "phoneInvalid")
                  : undefined
              }
            />
          </div>
          <div>
            <Turnstile reset={state} />
            <Button type="submit" size="lg" block loading={pending}>
              {t("submit")}
            </Button>
          </div>
        </form>
      </section>
      {notFound ? (
        <p
          role="alert"
          data-testid="track-banner"
          className="flex min-h-banner w-full items-center justify-center rounded-lg bg-status-danger px-4 text-center text-body font-semibold text-status-on-danger"
        >
          {t(state.by === "tracking" ? "notFoundTracking" : "notFound")}
        </p>
      ) : null}
      {failure ? (
        <Alert variant="error" live>
          {failure}
        </Alert>
      ) : null}
      <div aria-live="polite">
        {order && status ? (
          <section
            aria-labelledby="track-result"
            data-testid="track-result"
            className="flex w-full flex-col gap-4 rounded-card border border-line-default bg-surface-card p-6 shadow-card"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="track-result" className="text-h2 tabular-nums text-fg-primary">
                {tAccount("orderTitle", { number: String(order.display_id) })}
              </h2>
              <OrderStatusBadge status={status} label={tAccount(`status.${status}`)} />
            </div>
            {status === "cancelled" && !cancelled ? (
              <Alert variant="warning">{tAccount("cancelledNotice")}</Alert>
            ) : null}
            <GuestStepper
              steps={timeline(order, order.placed_at, order.pickup_ready_at)}
              shipments={order.shipments}
              status={status}
              pickup={order.fulfilment === "pickup"}
              locale={locale}
              eta={etaDate(order, locale)}
              didNotArrive={!!order.parcel_did_not_arrive && status !== "cancelled"}
            />
            <ReturnStates returns={orderReturns(order)} locale={locale} />
            <ExchangeStates exchanges={order.exchanges ?? []} locale={locale} />
            {found?.cancel ? (
              <CancelOrder
                key={found.cancel.token}
                number={found.display_id}
                cancel={cancelGuestOrder.bind(null, found.cancel.order_id, found.cancel.token)}
                onCancelled={() => setCancelledIn(state)}
              />
            ) : null}
            {status === "delivered" ? (
              <p data-testid="track-return" className="text-body text-fg-secondary">
                {hotline
                  ? t.rich("returnCall", {
                      phone: hotline,
                      a: (c) => (
                        <a href={`tel:${hotline.replace(/[^\d+]/g, "")}`} className={link}>
                          {c}
                        </a>
                      ),
                    })
                  : t.rich("returnContact", {
                      a: (c) => (
                        <a href={contactHref} className={link}>
                          {c}
                        </a>
                      ),
                    })}
              </p>
            ) : null}
          </section>
        ) : null}
      </div>
    </div>
  );
}
