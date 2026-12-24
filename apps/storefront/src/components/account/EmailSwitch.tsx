"use client";

import { useLocale, useTranslations } from "next-intl";
import { useActionState } from "react";
import { setEmailPreference, type EmailSwitchState } from "../../lib/actions/account.ts";
import { safeAction } from "../../lib/safe-action.ts";
import { PendingSubmit } from "./PendingSubmit.tsx";

const TEXT = {
  alerts: {
    title: "alertEmails",
    on: "alertEmailsOn",
    off: "alertEmailsOff",
    turnOn: "alertEmailsTurnOn",
    turnOff: "alertEmailsTurnOff",
  },
  reviews: {
    title: "reviewEmails",
    on: "reviewEmailsOn",
    off: "reviewEmailsOff",
    turnOn: "reviewEmailsTurnOn",
    turnOff: "reviewEmailsTurnOff",
  },
} as const;

/**
 * Turns one kind of email (`reviews`: review requests, `alerts`: price and stock alerts) on or off
 * for the account's address (issues 1738, 1718): the way back for whoever pressed the link in such
 * an email. The button stays, so it keeps the focus; the answer is announced in a status line.
 * Strings: the "account" messages.
 */
export function EmailSwitch({ topic, receive }: { topic: keyof typeof TEXT; receive: boolean }) {
  const text = TEXT[topic];
  const t = useTranslations("account");
  const locale = useLocale();
  const [state, action] = useActionState<EmailSwitchState, FormData>(
    safeAction(setEmailPreference, (prev) => ({ status: "error", receive: prev.receive })),
    {
      status: "idle",
      receive,
    },
  );
  return (
    <form action={action} data-testid={`${topic}-emails`} className="flex flex-col gap-2">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="topic" value={topic} />
      <input type="hidden" name="receive" value={state.receive ? "" : "1"} />
      <div className="flex items-center justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="text-body font-semibold text-fg-primary">{t(text.title)}</h3>
          <p className="text-body text-fg-secondary">{t(state.receive ? text.on : text.off)}</p>
        </div>
        <PendingSubmit
          variant="secondary"
          aria-label={t(state.receive ? text.turnOff : text.turnOn)}
        >
          {t(state.receive ? "turnOff" : "turnOn")}
        </PendingSubmit>
      </div>
      <p role="status" className="text-body text-fg-primary empty:hidden">
        {state.status === "idle" ? null : t(`emails_${state.status}`)}
      </p>
    </form>
  );
}
