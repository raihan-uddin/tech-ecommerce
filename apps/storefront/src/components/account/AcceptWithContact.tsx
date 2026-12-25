"use client";

import { Button, formatPrice, useKeptForm } from "@technova/ui";
import { useLocale, useTranslations } from "next-intl";
import { acceptWithContact, type AcceptState } from "../../lib/actions/builder-account.ts";
import { keepTyped, notify, safeAction } from "../../lib/safe-action.ts";
import { LockContactFields } from "../builder/LockContactFields.tsx";

const IDLE: AcceptState = { status: "idle" };

/**
 * Accept & Order for a quotation that asks for a lock that is out of stock (issue 609): who to call
 * about it comes first. When a price changed since the quote, the same form shows both totals and
 * accepts today's; the name and mobile stay as typed and are never put in the address.
 */
export function AcceptWithContact({ id, number }: { id: string; number: string }) {
  const t = useTranslations("account");
  const locale = useLocale();
  const { state, dispatch, pending, onSubmit, onInput, errors } = useKeptForm(
    // No answer: a toast says so; the total asked for and what was typed stay (issue 1847).
    safeAction(
      acceptWithContact,
      (prev) => {
        notify("retry");
        return { ...prev };
      },
      keepTyped,
    ),
    IDLE,
  );
  const price = state.status === "price" ? state : null;
  return (
    <form
      action={dispatch}
      onSubmit={onSubmit}
      onInput={onInput}
      noValidate
      data-testid="accept-contact"
      className="flex flex-col gap-3 rounded-lg border border-line-default bg-surface-page p-4"
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="id" value={id} />
      {price ? <input type="hidden" name="accept_total" value={price.total} /> : null}
      <LockContactFields
        errors={errors}
        problem={state.status === "bot" || state.status === "limited" ? state.status : undefined}
        reset={state}
      />
      {price ? (
        <div
          role="alert"
          data-testid="price-confirm"
          className="flex flex-col gap-1 rounded-lg border border-status-warning bg-status-warning-soft p-4 text-body text-fg-primary"
        >
          <p className="font-semibold">{t("quoteConfirmTitle", { number })}</p>
          <p className="tabular-nums">
            {t("quoteConfirmText", {
              quoted: formatPrice(price.quoted),
              total: formatPrice(price.total),
              count: price.changes,
              n: String(price.changes),
            })}
          </p>
        </div>
      ) : null}
      <Button
        type="submit"
        loading={pending}
        className="self-start max-md:w-full"
        aria-label={price ? undefined : t("quoteAcceptFor", { number })}
      >
        {price ? t("quoteConfirmYes", { total: formatPrice(price.total) }) : t("quoteAccept")}
      </Button>
    </form>
  );
}
