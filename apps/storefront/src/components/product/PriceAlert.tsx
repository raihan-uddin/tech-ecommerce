"use client";

import { Alert, Button, cx, formatPrice, Input, useKeptForm } from "@technova/ui";
import { IconBell } from "@technova/ui/icons";
import { useLocale, useTranslations } from "next-intl";
import { useEffect } from "react";
import { setPriceAlert, type DemandState } from "../../lib/actions/demand.ts";
import { keepTyped, safeAction } from "../../lib/safe-action.ts";
import { AlertOwnNote, alertWaits } from "../stock/AlertOwnNote.tsx";
import { Turnstile } from "../Turnstile.tsx";
import { track } from "../analytics/track.ts";

const IDLE: DemandState = { status: "idle" };

/**
 * "Notify me when the price drops" (T-03 198:3669; issue 905): a price and an email, sent to
 * the backend's price alerts. No account needed; a signed-in customer finds the alert under
 * /account/alerts. The grey row (padding 16, radius 12) sits in the price history card, or in
 * a card of its own when the product has no chart yet. On phones the price, the email and the
 * button each take a row. Strings: the "stock" messages.
 */
export function PriceAlert({
  variantId,
  price,
  className,
}: {
  variantId: string;
  /** The price shown now, whole taka: the alert price has to be below it. */
  price: number;
  className?: string;
}) {
  const t = useTranslations("stock");
  const tBot = useTranslations("turnstile");
  const locale = useLocale();
  const { state, dispatch, pending, onSubmit, onInput, errors } = useKeptForm(
    safeAction(setPriceAlert, () => ({ status: "failed" }), keepTyped),
    IDLE,
  );
  // GA4 generate_lead (issue 552): a price alert was set. Nothing the shopper typed is sent.
  useEffect(() => {
    if (state.status === "sent") track("generate_lead", { lead_source: "price_alert" });
  }, [state]);
  const box = cx("scroll-mt-4 rounded-card bg-surface-page p-4", className);

  if (state.status === "sent") {
    return (
      <div id="price-alert" data-testid="price-alert" className={box}>
        <Alert variant={alertWaits(state.own) ? "warning" : "success"} live>
          {t("priceAlertSent", { price: formatPrice(state.amount ?? 0) })}{" "}
          {state.own ? <AlertOwnNote own={state.own} /> : null}
        </Alert>
      </div>
    );
  }
  const amountError = errors.target_amount
    ? t("errorAlertPrice", { price: formatPrice(price) })
    : undefined;
  const emailError = errors.email
    ? t(errors.email === "required" ? "errorRequired" : "errorEmail")
    : undefined;
  return (
    <form
      id="price-alert"
      data-testid="price-alert"
      action={dispatch}
      onSubmit={onSubmit}
      onInput={onInput}
      noValidate
      aria-label={t("priceAlertTitle")}
      className={cx(box, "flex flex-wrap items-start gap-3")}
    >
      <input type="hidden" name="variant_id" value={variantId} />
      <input type="hidden" name="price" value={price} />
      <input type="hidden" name="locale" value={locale} />
      {/* Honeypot, as in the other demand forms: people and assistive tech never see it. */}
      <input
        type="text"
        name="website"
        tabIndex={-1}
        autoComplete="off"
        aria-hidden
        className="sr-only"
      />
      <p className="flex min-h-11 min-w-48 flex-1 items-center gap-3 text-body font-medium text-fg-primary md:min-h-10">
        <IconBell size={16} className="shrink-0" />
        {t("priceAlertText")}
      </p>
      <Input
        name="target_amount"
        inputMode="numeric"
        required
        hideLabel
        label={t("priceAlertAmount")}
        prefix="৳"
        // A first suggestion, 5% under the price now; the shopper changes it.
        defaultValue={Math.floor(price * 0.95)}
        error={amountError}
        className="w-32 max-md:basis-full"
      />
      <Input
        name="email"
        type="email"
        autoComplete="email"
        required
        hideLabel
        label={t("email")}
        placeholder={t("email")}
        error={emailError}
        className="w-56 max-md:basis-full"
      />
      <div className="max-md:w-full">
        <Turnstile reset={state} />
        <Button type="submit" loading={pending} className="max-md:w-full">
          {t("priceAlertSubmit")}
        </Button>
      </div>
      {state.status === "failed" || state.status === "bot" ? (
        <Alert variant="error" live className="basis-full">
          {state.status === "bot" ? tBot("failed") : t("failed")}
        </Alert>
      ) : null}
    </form>
  );
}
