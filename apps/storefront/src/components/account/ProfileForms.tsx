"use client";

import { Alert, Button, Input } from "@technova/ui";
import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { updateProfile, type ProfileState } from "../../lib/actions/account.ts";
import { sendPasswordLink, type ForgotState } from "../../lib/actions/auth.ts";
import { Turnstile } from "../Turnstile.tsx";

/**
 * Profile details (F-36 252:55413, #223): the name can be changed; the mobile number (the login)
 * and the email are shown read-only, with how to change them.
 */
export function ProfileForm({
  locale,
  customer,
  saved,
}: {
  locale: "en" | "bn";
  customer: { first_name: string; last_name: string; phone: string; email: string };
  /** The page was reached right after a save. */
  saved: boolean;
}) {
  const t = useTranslations("account");
  const tAuth = useTranslations("auth");
  const [state, action, pending] = useActionState<ProfileState, FormData>(updateProfile, {
    status: "idle",
  });
  return (
    <form action={action} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="locale" value={locale} />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Input
          label={tAuth("firstName")}
          name="first_name"
          autoComplete="given-name"
          required
          maxLength={100}
          defaultValue={customer.first_name}
          error={state.status === "invalid" ? tAuth("required") : undefined}
        />
        <Input
          label={tAuth("lastName")}
          name="last_name"
          autoComplete="family-name"
          maxLength={100}
          defaultValue={customer.last_name}
        />
        {/* readOnly, not disabled: the value stays readable, focusable and selectable. Neither
            field has a name, so nothing is sent for them. */}
        <Input
          label={tAuth("phone")}
          readOnly
          value={customer.phone}
          inputMode="tel"
          helper={t("mobileHelp")}
        />
        <Input
          label={tAuth("email")}
          readOnly
          value={customer.email}
          placeholder={t("noEmail")}
          helper={t("emailHelp")}
        />
      </div>
      {state.status === "error" ? (
        <Alert variant="error" live>
          {t("saveError")}
        </Alert>
      ) : saved && state.status === "idle" ? (
        <Alert variant="success" live>
          {t("saved")}
        </Alert>
      ) : null}
      <Button type="submit" loading={pending} disabled={pending} className="self-start">
        {t("saveChanges")}
      </Button>
    </form>
  );
}

/**
 * Password row (F-36 252:55413): the label and the emailed-link explanation on the left, Change
 * on the right. Change still emails the single-use link. There is no last-changed date on the
 * store customer, so the row does not invent one.
 */
export function PasswordLinkForm({ locale, email }: { locale: "en" | "bn"; email: string }) {
  const t = useTranslations("account");
  const tAuth = useTranslations("auth");
  const tBot = useTranslations("turnstile");
  const [state, action, pending] = useActionState<ForgotState, FormData>(sendPasswordLink, {
    status: "idle",
  });
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="locale" value={locale} />
      <div>
        <div data-testid="password-row" className="flex items-center justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            <h3 className="text-body font-semibold text-fg-primary">{tAuth("password")}</h3>
            <p className="text-body text-fg-secondary">{t("passwordText", { email })}</p>
          </div>
          <Button
            type="submit"
            variant="secondary"
            loading={pending}
            disabled={pending}
            // Figma's visible label is just "Change"; the name says what it changes (and keeps
            // the visible word, WCAG 2.5.3).
            aria-label={t("changePasswordLabel")}
            className="shrink-0"
          >
            {t("changePassword")}
          </Button>
        </div>
        <Turnstile reset={state} />
      </div>
      {state.status === "sent" ? (
        <Alert variant="success" live>
          {t("passwordSent", { email })}
        </Alert>
      ) : state.status === "rate" ? (
        <Alert variant="warning" live>
          {tAuth("rate", { minutes: state.minutes })}
        </Alert>
      ) : state.status === "error" ? (
        <Alert variant="error" live>
          {tAuth("error")}
        </Alert>
      ) : state.status === "bot" ? (
        <Alert variant="error" live>
          {tBot("failed")}
        </Alert>
      ) : null}
    </form>
  );
}
