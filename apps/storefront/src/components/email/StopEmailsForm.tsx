"use client";

import { Alert, Button, ButtonLink } from "@technova/ui";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useRef, useState, type ReactNode } from "react";
import { setEmails } from "../../lib/actions/email-opt-out.ts";
import { reloadWithToken, safeAction } from "../../lib/safe-action.ts";
import { isStopToken, type StopState } from "../../lib/email-opt-out.ts";

/**
 * The page a "stop these emails" link opens (issues 1738, 1718). The token is in the fragment, so
 * it reaches no server log or referrer, and only a button sends it: opening the page (what a mail
 * scanner does) changes nothing. The link can only stop; the answer has an undo button for that
 * very stop. Turning the emails on later is done in the account.
 */
export function StopEmailsForm({
  accountHref,
  contactHref,
}: {
  accountHref: string;
  contactHref?: string | undefined;
}) {
  const t = useTranslations("emailStop");
  const [token, setToken] = useState<string | null>(null);
  const [state, action, pending] = useActionState<StopState, FormData>(
    safeAction(
      setEmails,
      (prev) => ({ status: "error", stopped: "stopped" in prev ? prev.stopped : undefined }),
      reloadWithToken,
    ),
    {
      status: "idle",
    },
  );
  useEffect(() => {
    const { hash, pathname, search } = window.location;
    setToken(new URLSearchParams(hash.slice(1)).get("token") ?? "");
    if (hash) {
      window.history.replaceState(window.history.state, "", pathname + search);
      // Next's router keeps the address it started with, token included, and writes it back on
      // its next update. It learns the new one only from its own patched replaceState (null
      // state), which is in place once this commit's effects have run (as in ConfirmEmailForm).
      queueMicrotask(() => window.history.replaceState(null, "", pathname + search));
    }
    // Another link pasted into this tab only changes the fragment: start again with it.
    const onHash = () => {
      if (new URLSearchParams(window.location.hash.slice(1)).has("token")) window.location.reload();
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  if (state.status === "incomplete" || (token !== null && !isStopToken(token))) {
    return <Answer variant="error">{t("incomplete")}</Answer>;
  }
  const ways = (
    <div className="flex flex-wrap gap-3">
      <ButtonLink href={accountHref}>{t("toAccount")}</ButtonLink>
      {contactHref ? (
        <ButtonLink href={contactHref} variant="secondary">
          {t("toContact")}
        </ButtonLink>
      ) : null}
    </div>
  );
  if (state.status === "dead" || state.status === "late") {
    return (
      <Answer variant={state.status === "dead" ? "error" : "info"} more={ways}>
        {t(state.status)}
      </Answer>
    );
  }
  if (state.status === "undone") {
    return (
      <Answer variant="success" more={ways}>
        {t(`undone.${state.topic}`)}
      </Answer>
    );
  }

  const stopped =
    state.status === "stopped"
      ? state
      : state.status === "error" || state.status === "rate"
        ? state.stopped
        : undefined;
  return (
    <form action={action} className="flex flex-col items-start gap-4">
      <input type="hidden" name="token" value={token ?? ""} />
      {stopped ? (
        <Answer variant="success">{t(`stopped.${stopped.topic}`)}</Answer>
      ) : (
        <p className="text-body text-fg-secondary">{t("ready")}</p>
      )}
      <p className="text-body text-fg-secondary">{t("orders")}</p>
      {stopped ? <p className="text-body text-fg-secondary">{t("undoNote")}</p> : null}
      {state.status === "rate" ? (
        <Alert variant="warning" live>
          {t("rate", { minutes: state.minutes })}
        </Alert>
      ) : state.status === "error" ? (
        <Alert variant="error" live>
          {t("error")}
        </Alert>
      ) : null}
      <Button
        type="submit"
        variant={stopped ? "secondary" : "primary"}
        loading={pending}
        disabled={!token}
      >
        {stopped ? t("undoButton") : t("stopButton")}
      </Button>
    </form>
  );
}

/** An answer: it takes the focus, so keyboard and screen-reader users land on it. */
function Answer({
  variant,
  children,
  more,
}: {
  variant: "success" | "error" | "info";
  children: ReactNode;
  more?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div className="flex flex-col items-start gap-4 self-stretch">
      <div
        ref={ref}
        tabIndex={-1}
        className="self-stretch rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        <Alert variant={variant} live>
          {children}
        </Alert>
      </div>
      {more}
    </div>
  );
}
