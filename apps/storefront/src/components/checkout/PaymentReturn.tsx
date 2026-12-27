"use client";

import { Alert, Button, ButtonLink } from "@technova/ui";
import { useTranslations } from "next-intl";
import { useActionState, useCallback, useEffect, useState, useTransition } from "react";
import { localePath } from "../../i18n/alternates.ts";
import {
  cancelPayment,
  confirmPayment,
  leavePaidCart,
  type CancelPaymentState,
  type ConfirmPaymentState,
} from "../../lib/actions/checkout.ts";
import { routes } from "../../lib/routes.ts";
import { settle } from "../../lib/safe-action.ts";

/** A gateway may need a moment after sending the shopper back: ask this often, this far apart. */
const TRIES = 3;
const WAIT_MS = 3000;

type Status = ConfirmPaymentState["status"] | "checking";
const VARIANT = {
  pending: "warning",
  unsure: "warning",
  problem: "warning",
  soldOut: "warning",
  none: "info",
  received: "success",
} as const;
const TEXT = {
  pending: "payPending",
  unsure: "payUnsure",
  problem: "payProblem",
  soldOut: "paySoldOut",
  none: "payNone",
  received: "payReceived",
} as const;

/**
 * The shopper is back from the payment gateway (F-19e 252:46370). Asks the server to confirm the
 * payment of the cart in this browser. The server sends the browser on when it knows: to the
 * order confirmation when paid, back to checkout when the gateway said no. What stays here is
 * what it cannot settle yet. `phone` is the shop's hotline from business settings, shown when
 * staff must follow up.
 */
export function PaymentReturn({
  locale,
  phone,
}: {
  locale: "en" | "bn";
  phone?: string | undefined;
}) {
  const t = useTranslations("checkout");
  const [status, setStatus] = useState<Status>("checking");
  const waiting = status === "pending" || status === "unsure";
  /** "Back to checkout" while the payment is unknown warns first: paying again charges twice. */
  const [leaving, setLeaving] = useState(false);
  const [canLeave, setCanLeave] = useState(false);
  const [, startTransition] = useTransition();
  const cart = localePath(routes.cart, locale);
  /** Sold out: the open payment still holds the cart, so changing the cart starts with a cancel. */
  const [cancelled, cancel, cancelling] = useActionState<CancelPaymentState, FormData>(
    cancelPayment,
    { status: "idle" },
  );

  const check = useCallback(() => {
    setStatus("checking");
    setLeaving(false);
    startTransition(async () => {
      let result: ConfirmPaymentState = { status: "pending" };
      try {
        for (let i = 0; i < TRIES; i++) {
          if (i) await new Promise((r) => setTimeout(r, WAIT_MS));
          // The gateway's parameters are not read: out of the address before the order page opens,
          // which hands its referrer to analytics (issue 558). Next's own state is kept, so the
          // router does not start a navigation; it may write the address back, hence every time.
          window.history.replaceState(window.history.state, "", window.location.pathname);
          result = await confirmPayment(locale);
          if (result.status !== "pending") break;
        }
      } catch {
        // Our own server did not answer: the payment is unknown, so the shopper may ask again.
      }
      setCanLeave(result.status === "problem" && !!result.canLeave);
      setStatus(result.status);
    });
  }, [locale]);

  useEffect(check, [check]);

  // Only once the message is on the page: closed or lost before that, the next visit says it again.
  useEffect(() => {
    if (status === "received") void leavePaidCart().catch(() => undefined);
  }, [status]);

  const checkout = localePath(routes.checkout, locale);
  const startNew = (label: "payCart" | "openNew") => (
    <Button
      size="lg"
      variant="secondary"
      onClick={() =>
        startTransition(async () => {
          await settle(leavePaidCart, () => undefined);
          window.location.assign(cart);
        })
      }
    >
      {t(label)}
    </Button>
  );
  return (
    <section
      aria-labelledby="pay-title"
      aria-busy={status === "checking"}
      className="mx-auto flex w-full max-w-120 flex-col items-center gap-3.5 rounded-2xl bg-surface-card p-6 shadow-overlay md:p-8"
    >
      {status === "checking" ? (
        <span
          aria-hidden
          className="size-16 rounded-full border-4 border-brand-primary border-r-transparent motion-safe:animate-spin"
        />
      ) : null}
      <h1 id="pay-title" className="text-center text-h2 text-fg-primary">
        {t(
          status === "received"
            ? "payReceivedTitle"
            : status === "soldOut"
              ? "payFailedTitle"
              : "payTitle",
        )}
      </h1>
      {status === "checking" ? (
        <p role="status" className="text-center text-body text-fg-secondary">
          {t("payChecking")}
        </p>
      ) : (
        <Alert variant={VARIANT[status]} live className="self-stretch">
          {t(TEXT[status])}
          {(status === "problem" || waiting) && phone ? (
            <> {t("payProblemCall", { phone })}</>
          ) : null}
        </Alert>
      )}
      {waiting || status === "problem" ? (
        <div className="flex flex-col gap-3 self-stretch">
          <Button size="lg" onClick={check}>
            {t("payCheckAgain")}
          </Button>
          {waiting && !leaving ? (
            <Button size="lg" variant="secondary" onClick={() => setLeaving(true)}>
              {t("payBack")}
            </Button>
          ) : null}
          {status === "problem" && !canLeave ? (
            // The shopper's own cart: its page offers to cancel the payment.
            <ButtonLink href={cart} size="lg" variant="secondary">
              {t("payCart")}
            </ButtonLink>
          ) : null}
          {status === "problem" ? startNew(canLeave ? "payCart" : "openNew") : null}
        </div>
      ) : status === "soldOut" ? (
        <form action={cancel} className="flex flex-col gap-3 self-stretch">
          <input type="hidden" name="locale" value={locale} />
          <Button type="submit" size="lg" loading={cancelling}>
            {t("openCancel")}
          </Button>
          {cancelled.status === "unknown" && !cancelling ? (
            <>
              <Alert variant="warning" live>
                {t("openUnknown")}
                {phone ? <> {t("payProblemCall", { phone })}</> : null}
              </Alert>
              {startNew("openNew")}
            </>
          ) : null}
        </form>
      ) : status === "none" || status === "received" ? (
        <ButtonLink href={cart} size="lg" variant="secondary" className="self-stretch">
          {t("payCart")}
        </ButtonLink>
      ) : null}
      {waiting && leaving ? (
        <Alert variant="warning" live className="self-stretch">
          <span className="flex flex-col items-start gap-3">
            {t("payBackWarn")}
            <ButtonLink href={checkout} variant="secondary">
              {t("payBackAnyway")}
            </ButtonLink>
          </span>
        </Alert>
      ) : null}
    </section>
  );
}
