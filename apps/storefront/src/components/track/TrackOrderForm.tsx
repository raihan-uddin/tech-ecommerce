"use client";

import { Alert, Button, Input, PhoneInput } from "@technova/ui";
import { useLocale, useTranslations } from "next-intl";
import { startTransition, useActionState, useState, type FormEvent } from "react";
import { lookupOrder, type LookupState } from "../../lib/actions/track.ts";
import { parseLookup, timeline, trackingStatus, type LookupErrors } from "../../lib/orders.ts";
import { OrderStatusBadge } from "../account/OrderStatusBadge.tsx";
import { TrackingTimeline } from "../account/TrackingTimeline.tsx";

// Guest order lookup (#710): order number + the mobile number given at checkout, then the same
// status and timeline as the account order page (F-27 252:50857, M20 136:614; the form itself has
// no frame and follows the sign-in form, F-21c). The page around it stays static: the answer
// lives only in this component's state. Needs the "track" messages and the "account" messages in
// TRACKING_MESSAGE_KEYS (lib/orders.ts) in a NextIntlClientProvider.

export function TrackOrderForm() {
  const t = useTranslations("track");
  const tAccount = useTranslations("account");
  const locale = useLocale();
  const [state, dispatch, pending] = useActionState<LookupState, FormData>(lookupOrder, {
    status: "idle",
  });
  const [local, setLocal] = useState<LookupErrors | null>(null);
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
  const failure =
    state.status === "notFound"
      ? t("notFound")
      : state.status === "rate"
        ? t("rate", { minutes: String(state.minutes) })
        : state.status === "error"
          ? t("error")
          : null;
  const order = state.status === "found" && !local ? state.order : null;
  const status = order ? trackingStatus(order) : null;

  return (
    <div className="flex flex-col gap-5">
      <form action={dispatch} onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2">
          <Input
            label={t("orderNumber")}
            name="display_id"
            inputMode="numeric"
            autoComplete="off"
            maxLength={12}
            helper={t("orderNumberHelp")}
            required
            error={
              errors.display_id
                ? t(errors.display_id === "required" ? "required" : "orderNumberInvalid")
                : undefined
            }
          />
          <PhoneInput
            label={t("phone")}
            name="phone"
            helper={t("phoneHelp")}
            required
            error={
              errors.phone
                ? t(errors.phone === "required" ? "required" : "phoneInvalid")
                : undefined
            }
          />
        </div>
        <Button type="submit" size="lg" loading={pending} className="md:self-start">
          {t("submit")}
        </Button>
      </form>
      {!local && failure ? (
        <Alert variant="error" live>
          {failure}
        </Alert>
      ) : null}
      {/* Announced when the answer arrives. */}
      <div aria-live="polite">
        {order && status ? (
          <section
            aria-labelledby="track-result"
            data-testid="track-result"
            className="flex flex-col gap-4 border-t border-line-default pt-5"
          >
            <h2
              id="track-result"
              className="flex flex-wrap items-center gap-3 text-h2 tabular-nums text-fg-primary"
            >
              {tAccount("orderTitle", { number: String(order.display_id) })}
              <OrderStatusBadge status={status} label={tAccount(`status.${status}`)} />
            </h2>
            {status === "cancelled" ? (
              <Alert variant="warning">{tAccount("cancelledNotice")}</Alert>
            ) : null}
            <TrackingTimeline
              steps={timeline(order, order.placed_at, order.pickup_ready_at)}
              shipments={order.shipments}
              status={status}
              pickup={order.fulfilment === "pickup"}
              locale={locale}
            />
          </section>
        ) : null}
      </div>
    </div>
  );
}
