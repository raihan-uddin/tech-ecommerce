"use client";

import { Alert, Button, ButtonLink } from "@technova/ui";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useRef, useTransition } from "react";
import { localePath } from "../../i18n/alternates.ts";
import {
  cancelPayment,
  leavePaidCart,
  type CancelPaymentState,
} from "../../lib/actions/checkout.ts";
import type { OpenPaymentAnswer } from "../../lib/checkout-data.ts";
import { routes } from "../../lib/routes.ts";

/**
 * On the cart and the checkout while an online payment for the cart is open (issue 1887): the cart
 * cannot be changed, and these are the ways on. It takes focus: who tried to change the cart is
 * sent here, and goes on from the reason. `asked` is what the gateway said just now
 * (`askOpenPayment`): only an unpaid payment has the link to `url`, the gateway's page. When the
 * gateway does not say, the shopper can leave this cart as it is and start a new one; `phone` is
 * the shop's hotline from business settings.
 */
export function OpenPayment({
  locale,
  asked,
  url,
  phone,
}: {
  locale: "en" | "bn";
  asked: OpenPaymentAnswer;
  url?: string | undefined;
  phone?: string | undefined;
}) {
  const t = useTranslations("checkout");
  const [state, cancel, cancelling] = useActionState<CancelPaymentState, FormData>(cancelPayment, {
    status: "idle",
  });
  const unknown = asked === "unknown" || state.status === "unknown";
  // Staff settled it: nothing to pay or to check, only to cancel.
  const returned = asked === "returned";
  const [leaving, startTransition] = useTransition();
  const cart = localePath(routes.cart, locale);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => ref.current?.focus(), []);

  return (
    <section
      ref={ref}
      tabIndex={-1}
      aria-labelledby="open-payment"
      className="flex flex-col gap-3.5 rounded-card border border-line-default bg-surface-card p-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring md:p-5"
    >
      <h2 id="open-payment" className="text-h4 text-fg-primary">
        {t(returned ? "openReturnedTitle" : "openTitle")}
      </h2>
      <p className="max-w-prose text-body text-fg-secondary">
        {t(returned ? "openReturned" : "openText")}
        {returned && phone ? <> {t("payProblemCall", { phone })}</> : null}
      </p>
      <div className="flex flex-col gap-3 md:flex-row md:flex-wrap">
        {url && asked === "open" && !unknown ? (
          <ButtonLink href={url} size="lg">
            {t("openContinue")}
          </ButtonLink>
        ) : null}
        {/* Beside the link: who approved a bKash payment may think that it is paid. */}
        {returned ? null : (
          <ButtonLink href={localePath(routes.paymentReturn, locale)} size="lg" variant="secondary">
            {t("openCheck")}
          </ButtonLink>
        )}
        <form action={cancel} className="contents">
          <input type="hidden" name="locale" value={locale} />
          <Button
            type="submit"
            size="lg"
            variant={returned ? "secondary" : "ghost"}
            loading={cancelling}
          >
            {t("openCancel")}
          </Button>
        </form>
      </div>
      {unknown && !cancelling ? (
        <Alert variant="warning" live>
          <span className="flex flex-col items-start gap-3">
            <span>
              {t(state.status === "unknown" ? "openUnknown" : "openUnsure")}
              {phone ? <> {t("payProblemCall", { phone })}</> : null}
            </span>
            <Button
              variant="secondary"
              loading={leaving}
              onClick={() =>
                startTransition(async () => {
                  await leavePaidCart();
                  window.location.assign(cart);
                })
              }
            >
              {t("openNew")}
            </Button>
          </span>
        </Alert>
      ) : null}
    </section>
  );
}
