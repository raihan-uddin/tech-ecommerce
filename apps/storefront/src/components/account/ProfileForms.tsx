"use client";

import { Alert, Button, ButtonLink, Input, PhoneInput, useKeptForm } from "@technova/ui";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useState } from "react";
import {
  changePassword,
  confirmEmailChange,
  connectGoogleWithPassword,
  requestEmailChange,
  updateProfile,
  type ConnectGoogleState,
  type EmailChangeState,
  type EmailConfirmState,
  type PasswordChangeState,
  type ProfileState,
} from "../../lib/actions/account.ts";

/**
 * Profile details (F-36 252:55413, #223): the name can be changed; the mobile number (the login)
 * and the email are shown read-only, with how to change them. An account without a number (made
 * with Google, #920) adds one here, once.
 */
export function ProfileForm({
  locale,
  customer,
  saved,
  addPhone,
}: {
  locale: "en" | "bn";
  customer: { first_name: string; last_name: string; phone: string; email: string };
  /** The page was reached right after a save. */
  saved: boolean;
  /** Sent here right after a Google sign-up: ask for the number, then go on to `next`. */
  addPhone?: { next: string } | undefined;
}) {
  const t = useTranslations("account");
  const tAuth = useTranslations("auth");
  const { state, dispatch, pending, onSubmit, onInput, errors } = useKeptForm<ProfileState>(
    updateProfile,
    { status: "idle" },
  );
  return (
    <form
      action={dispatch}
      onSubmit={onSubmit}
      onInput={onInput}
      noValidate
      className="flex flex-col gap-4"
    >
      <input type="hidden" name="locale" value={locale} />
      {addPhone && !customer.phone ? (
        <>
          <input type="hidden" name="next" value={addPhone.next} />
          <Alert variant="info">{t("addMobile")}</Alert>
        </>
      ) : null}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Input
          label={tAuth("firstName")}
          name="first_name"
          autoComplete="given-name"
          required
          maxLength={100}
          defaultValue={customer.first_name}
          error={errors.first_name ? tAuth("required") : undefined}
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
        {customer.phone ? (
          <Input
            label={tAuth("phone")}
            readOnly
            value={customer.phone}
            inputMode="tel"
            helper={t("mobileHelp")}
          />
        ) : (
          <PhoneInput
            dial
            label={tAuth("phone")}
            name="phone"
            required={!!addPhone}
            helper={t("mobileAddHelp")}
            invalidMessage={tAuth("phoneInvalid")}
            error={
              state.status === "taken"
                ? t("mobileTaken")
                : errors.phone
                  ? tAuth("phoneInvalid")
                  : undefined
            }
          />
        )}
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
 * Change password form on Profile & Security (issue 789): requires the current password, checks
 * the password rule (10–128 chars with a digit), revokes other sessions and rotates the cookie.
 */
export function ChangePasswordForm({
  locale,
  hasGoogle = false,
}: {
  locale: "en" | "bn";
  /** The account also signs in with Google: after a change, suggest checking it (issue 1557). */
  hasGoogle?: boolean;
}) {
  const t = useTranslations("account");
  const tAuth = useTranslations("auth");
  const { state, dispatch, pending, onSubmit, onInput, errors } = useKeptForm<PasswordChangeState>(
    changePassword,
    { status: "idle" },
  );
  return (
    <form
      data-testid="password-change-form"
      action={dispatch}
      onSubmit={onSubmit}
      onInput={onInput}
      noValidate
      className="flex flex-col gap-4"
    >
      <input type="hidden" name="locale" value={locale} />
      <div className="flex flex-col gap-1">
        <h3 className="text-body font-semibold text-fg-primary">{t("changePasswordLabel")}</h3>
        <p className="text-body-sm text-fg-secondary">{t("passwordChangeHelp")}</p>
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Input
          label={t("currentPassword")}
          name="current_password"
          type="password"
          autoComplete="current-password"
          required
          error={
            errors.current_password
              ? tAuth("required")
              : state.status === "wrong"
                ? t("currentPasswordWrong")
                : undefined
          }
        />
        <Input
          label={tAuth("newPassword")}
          name="new_password"
          type="password"
          autoComplete="new-password"
          required
          helper={tAuth("passwordHelp")}
          error={
            errors.new_password === "weak"
              ? tAuth("passwordWeak")
              : errors.new_password
                ? tAuth("required")
                : undefined
          }
        />
        <Input
          label={tAuth("confirm")}
          name="confirm"
          type="password"
          autoComplete="new-password"
          required
          error={errors.confirm === "mismatch" ? tAuth("mismatch") : undefined}
        />
      </div>
      {state.status === "done" ? (
        <Alert variant="success" live>
          {t("passwordChanged")}
          {hasGoogle ? ` ${t("passwordChangedGoogle")}` : null}
        </Alert>
      ) : state.status === "noPassword" ? (
        <Alert variant="info" live>
          {t("passwordGoogle")}
        </Alert>
      ) : state.status === "rate" ? (
        <Alert variant="warning" live>
          {tAuth("rate", { minutes: state.minutes })}
        </Alert>
      ) : state.status === "error" ? (
        <Alert variant="error" live>
          {t("saveError")}
        </Alert>
      ) : null}
      <Button
        type="submit"
        variant="secondary"
        loading={pending}
        disabled={pending}
        className="self-start"
      >
        {t("changePasswordLabel")}
      </Button>
    </form>
  );
}

/**
 * Change email form on Profile & Security (issue 789): verifies the current password, emails a
 * single-use confirmation link to the new address and a notice to the old address.
 */
export function ChangeEmailForm({ locale, email }: { locale: "en" | "bn"; email: string }) {
  const t = useTranslations("account");
  const tAuth = useTranslations("auth");
  const { state, dispatch, pending, onSubmit, onInput, errors } = useKeptForm<EmailChangeState>(
    requestEmailChange,
    { status: "idle" },
  );
  return (
    <form
      data-testid="email-change-form"
      action={dispatch}
      onSubmit={onSubmit}
      onInput={onInput}
      noValidate
      className="flex flex-col gap-4 border-t border-line-default pt-4"
    >
      <input type="hidden" name="locale" value={locale} />
      <div className="flex flex-col gap-1">
        <h3 className="text-body font-semibold text-fg-primary">{t("changeEmailLabel")}</h3>
        <p className="text-body-sm text-fg-secondary">
          {email ? t("emailChangeHelp", { email }) : t("emailAddHelp")}
        </p>
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Input
          label={t("newEmail")}
          name="new_email"
          type="email"
          autoComplete="email"
          required
          maxLength={254}
          error={
            errors.new_email === "invalid"
              ? tAuth("emailInvalid")
              : errors.new_email
                ? tAuth("required")
                : state.status === "same"
                  ? t("emailSame")
                  : state.status === "taken"
                    ? t("emailTaken")
                    : undefined
          }
        />
        <Input
          label={t("currentPassword")}
          name="current_password"
          type="password"
          autoComplete="current-password"
          required
          error={
            errors.current_password
              ? tAuth("required")
              : state.status === "wrong"
                ? t("currentPasswordWrong")
                : undefined
          }
        />
      </div>
      {state.status === "sent" ? (
        <Alert variant="success" live>
          {t("emailConfirmSent", { email: state.email })}
        </Alert>
      ) : state.status === "noPassword" ? (
        <Alert variant="info" live>
          {t("emailGoogle")}
        </Alert>
      ) : state.status === "unavailable" ? (
        <Alert variant="warning" live>
          {t("emailUnavailable")}
        </Alert>
      ) : state.status === "rate" ? (
        <Alert variant="warning" live>
          {tAuth("rate", { minutes: state.minutes })}
        </Alert>
      ) : state.status === "error" ? (
        <Alert variant="error" live>
          {t("saveError")}
        </Alert>
      ) : null}
      <Button
        type="submit"
        variant="secondary"
        loading={pending}
        disabled={pending}
        className="self-start"
      >
        {t("sendConfirmLink")}
      </Button>
    </form>
  );
}

/**
 * Confirmation step on /account/confirm-email (issue 789). The emailed link carries the token in
 * the fragment (`#token=…`), which no server, log or referrer sees; it is read here, taken out of
 * the address bar, and sent only when the customer presses the button (a POST), so link scanners
 * and prefetching cannot use it up.
 */
export function ConfirmEmailForm({ profileHref }: { profileHref: string }) {
  const t = useTranslations("account");
  const tAuth = useTranslations("auth");
  const [token, setToken] = useState<string | null>(null);
  const [state, action, pending] = useActionState<EmailConfirmState, FormData>(confirmEmailChange, {
    status: "idle",
  });
  useEffect(() => {
    const url = new URL(window.location.href);
    const found = new URLSearchParams(url.hash.slice(1)).get("token") ?? "";
    setToken(found);
    if (url.hash) window.history.replaceState(window.history.state, "", url.pathname + url.search);
  }, []);

  if (state.status === "done") {
    return (
      <div className="flex flex-col gap-4">
        <Alert variant="success" live>
          {t("emailConfirmed")}
        </Alert>
        <ButtonLink href={profileHref} className="self-start">
          {t("backToProfile")}
        </ButtonLink>
      </div>
    );
  }

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="token" value={token ?? ""} />
      <p className="text-body text-fg-secondary">{t("emailConfirmIntro")}</p>
      {state.status === "expired" || token === "" ? (
        <Alert variant="error" live>
          {t("emailConfirmExpired")}
        </Alert>
      ) : state.status === "taken" ? (
        <Alert variant="error" live>
          {t("emailTaken")}
        </Alert>
      ) : state.status === "rate" ? (
        <Alert variant="warning" live>
          {tAuth("rate", { minutes: state.minutes })}
        </Alert>
      ) : state.status === "error" ? (
        <Alert variant="error" live>
          {t("saveError")}
        </Alert>
      ) : null}
      <Button type="submit" loading={pending} disabled={pending || !token} className="self-start">
        {t("confirmEmailButton")}
      </Button>
    </form>
  );
}

/**
 * "Connect Google" on Profile & Security (issue 1557): the current password first, so a stolen
 * session alone cannot add the thief's Google login. On success the action sends the shopper to
 * Google.
 */
export function ConnectGoogleForm({ locale }: { locale: "en" | "bn" }) {
  const t = useTranslations("account");
  const tAuth = useTranslations("auth");
  const [state, action, pending] = useActionState<ConnectGoogleState, FormData>(
    connectGoogleWithPassword,
    { status: "idle" },
  );
  return (
    <form
      action={action}
      data-testid="connect-google-form"
      noValidate
      className="flex flex-col gap-3"
    >
      <input type="hidden" name="locale" value={locale} />
      <p className="text-body-sm text-fg-secondary">{t("connectGoogleHelp")}</p>
      <div className="flex flex-col gap-3 md:flex-row md:items-start">
        <Input
          label={t("connectGooglePassword")}
          name="current_password"
          type="password"
          autoComplete="current-password"
          required
          className="md:flex-1"
          error={
            state.status === "invalid"
              ? tAuth("required")
              : state.status === "wrong"
                ? t("currentPasswordWrong")
                : undefined
          }
        />
      </div>
      {state.status === "rate" ? (
        <Alert variant="warning" live>
          {tAuth("rate", { minutes: state.minutes })}
        </Alert>
      ) : state.status === "error" ? (
        <Alert variant="error" live>
          {t("googleConnectFailed")}
        </Alert>
      ) : null}
      <Button
        type="submit"
        variant="secondary"
        loading={pending}
        disabled={pending}
        className="self-start"
      >
        {t("connectGoogle")}
      </Button>
    </form>
  );
}
