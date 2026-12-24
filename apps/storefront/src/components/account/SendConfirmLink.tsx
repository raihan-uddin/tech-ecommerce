"use client";

import { useLocale, useTranslations } from "next-intl";
import { useActionState } from "react";
import { sendEmailConfirmation, type SendConfirmState } from "../../lib/actions/account.ts";
import { safeAction } from "../../lib/safe-action.ts";
import { PendingSubmit } from "./PendingSubmit.tsx";

/**
 * "Send the link again": emails the signed-in customer a link that confirms their account email
 * (issue 1588). The button stays after sending, so it keeps the focus; the answer is announced in
 * a status line. Strings: the "confirmEmail" messages. `next`: where to come back to when the
 * session has ended and the customer signs in again.
 */
export function SendConfirmLink({
  next,
  label = "sendAgain",
}: {
  next: string;
  label?: "send" | "sendAgain";
}) {
  const t = useTranslations("confirmEmail");
  const locale = useLocale();
  const [state, action] = useActionState<SendConfirmState, FormData>(
    safeAction(sendEmailConfirmation, () => ({ status: "error" })),
    {
      status: "idle",
    },
  );
  return (
    <form
      action={action}
      data-testid="send-confirm-link"
      className="flex flex-col items-start gap-2"
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="next" value={next} />
      <PendingSubmit variant="secondary">{t(label)}</PendingSubmit>
      <p role="status" className="text-body text-fg-primary empty:hidden">
        {state.status === "idle"
          ? null
          : state.status === "rate"
            ? t("rate", { minutes: String(state.minutes) })
            : t(state.status)}
      </p>
    </form>
  );
}
