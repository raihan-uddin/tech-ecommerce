"use client";

import { Alert, Button, ButtonLink } from "@technova/ui";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState, useTransition } from "react";
import { localePath } from "../../i18n/alternates.ts";
import { confirmPayment, type ConfirmPaymentState } from "../../lib/actions/checkout.ts";
import { routes } from "../../lib/routes.ts";

/** A gateway may need a moment after sending the shopper back: ask this often, this far apart. */
const TRIES = 3;
const WAIT_MS = 3000;

/**
 * The shopper is back from the payment gateway. Asks the server to confirm the payment of the
 * cart in this browser; on success the server sends the browser to the order confirmation.
 */
export function PaymentReturn({ locale }: { locale: "en" | "bn" }) {
  const t = useTranslations("checkout");
  const [status, setStatus] = useState<ConfirmPaymentState["status"] | "checking">("checking");
  const [, startTransition] = useTransition();

  const check = useCallback(() => {
    setStatus("checking");
    startTransition(async () => {
      let result: ConfirmPaymentState = { status: "pending" };
      try {
        for (let i = 0; i < TRIES; i++) {
          if (i) await new Promise((r) => setTimeout(r, WAIT_MS));
          result = await confirmPayment(locale);
          if (result.status !== "pending") break;
        }
      } catch {
        // Our own server did not answer: the payment is unknown, so the shopper may ask again.
      }
      setStatus(result.status);
    });
  }, [locale]);

  useEffect(check, [check]);

  const checkout = localePath(routes.checkout, locale);
  return (
    <section
      aria-labelledby="pay-title"
      aria-busy={status === "checking"}
      className="mx-auto flex w-full max-w-prose flex-col gap-4 rounded-card border border-line-default bg-surface-card p-5"
    >
      <h1 id="pay-title" className="text-h2 text-fg-primary">
        {t("payTitle")}
      </h1>
      {status === "checking" ? (
        <p role="status" className="text-body text-fg-secondary">
          {t("payChecking")}
        </p>
      ) : (
        <Alert
          variant={status === "pending" ? "warning" : status === "failed" ? "error" : "info"}
          live
        >
          {status === "pending"
            ? t("payPending")
            : status === "failed"
              ? t("payFailed")
              : t("payNone")}
        </Alert>
      )}
      {status === "pending" ? (
        <div className="flex flex-wrap gap-3">
          <Button onClick={check}>{t("payCheckAgain")}</Button>
          <ButtonLink href={checkout} variant="secondary">
            {t("payBack")}
          </ButtonLink>
        </div>
      ) : status === "failed" ? (
        <ButtonLink href={checkout} className="self-start">
          {t("payBack")}
        </ButtonLink>
      ) : status === "none" ? (
        <ButtonLink
          href={localePath(routes.cart, locale)}
          variant="secondary"
          className="self-start"
        >
          {t("payCart")}
        </ButtonLink>
      ) : null}
    </section>
  );
}
