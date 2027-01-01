"use client";

import {
  Alert,
  Button,
  ButtonLink,
  Input,
  PhoneInput,
  useKeptForm,
  type AlertVariant,
} from "@technova/ui";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useRef, useState, type ReactNode } from "react";
import {
  addEmailWithNumber,
  changePassword,
  confirmEmail,
  connectGoogleWithPassword,
  requestAccountDeletion,
  requestEmailChange,
  updateProfile,
  type AddEmailState,
  type ConnectGoogleState,
  type DeletionRequestState,
  type EmailChangeState,
  type EmailConfirmState,
  type PasswordChangeState,
  type ProfileState,
} from "../../lib/actions/account.ts";
import { keepTyped, reloadWithToken, safeAction } from "../../lib/safe-action.ts";
import { isEmailToken, isStaffEmailToken } from "../../lib/auth.ts";
import { SendConfirmLink } from "./SendConfirmLink.tsx";

/**
 * Profile details (F-36 252:55413, #223): the name can be changed; the mobile number (the login)
 * and the email are shown read-only, with how to change them. An account without a number (made
 * with Google, #920) adds one here, once.
 */
export function ProfileForm({
  locale,
  customer,
  noPassword,
  saved,
  addPhone,
}: {
  locale: "en" | "bn";
  customer: { first_name: string; last_name: string; phone: string; email: string };
  /** Signs in with Google only: the number is not the login. */
  noPassword: boolean;
  /** The page was reached right after a save. */
  saved: boolean;
  /** Sent here right after a Google sign-up: ask for the number, then go on to `next`. */
  addPhone?: { next: string } | undefined;
}) {
  const t = useTranslations("account");
  const tAuth = useTranslations("auth");
  const { state, dispatch, pending, onSubmit, onInput, errors } = useKeptForm<ProfileState>(
    safeAction(updateProfile, () => ({ status: "error" }), keepTyped),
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
            helper={t(noPassword ? "mobileHelpGoogle" : "mobileHelp")}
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
      {/* Not while a retry runs: the old error would say that it failed too (issue 2113). */}
      {state.status === "error" && !pending ? (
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
  /** The account also signs in with Google: say when a change removes it, and suggest checking it after (issue 1557). */
  hasGoogle?: boolean;
}) {
  const t = useTranslations("account");
  const tAuth = useTranslations("auth");
  const { state, dispatch, pending, onSubmit, onInput, errors } = useKeptForm<PasswordChangeState>(
    safeAction(changePassword, () => ({ status: "error" }), keepTyped),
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
        <p className="text-body-sm text-fg-secondary">
          {t("passwordChangeHelp")}
          {hasGoogle ? ` ${t("passwordChangeHelpGoogle")}` : null}
        </p>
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
          {state.googleRemoved
            ? ` ${t("passwordChangedGoogleRemoved")}`
            : hasGoogle
              ? ` ${t("passwordChangedGoogle")}`
              : null}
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
    safeAction(requestEmailChange, () => ({ status: "error" }), keepTyped),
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

/** A final answer that replaces the form: it takes the focus the removed button had. */
function ConfirmResult({
  variant,
  children,
  action,
}: {
  variant: AlertVariant;
  children: ReactNode;
  action: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div className="flex flex-col items-start gap-4">
      <div
        ref={ref}
        tabIndex={-1}
        className="self-stretch rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        <Alert variant={variant} live className="wrap-anywhere">
          {children}
        </Alert>
      </div>
      {action}
    </div>
  );
}

/**
 * The token in an email link's fragment, taken out of the address bar: null until it is read, ""
 * when there is none.
 */
function useLinkToken() {
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    const { hash, pathname, search } = window.location;
    setToken(new URLSearchParams(hash.slice(1)).get("token") ?? "");
    if (hash) {
      window.history.replaceState(window.history.state, "", pathname + search);
      // Next's router keeps the address it started with, token included, and writes it back on
      // its next update. It learns the new one only from its own patched replaceState (null
      // state), which is in place once this commit's effects have run.
      queueMicrotask(() => window.history.replaceState(null, "", pathname + search));
    }
    // Another link pasted into this tab only changes the fragment: start again with it. Any other
    // fragment ("Skip to content") must not reload the page and lose the token or the answer.
    const onHash = () => {
      if (new URLSearchParams(window.location.hash.slice(1)).has("token")) window.location.reload();
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return token;
}

/**
 * /account/add-email, the link that staff started for an account without an email (issue 2000):
 * the customer enters the mobile number they sign in with. The page tells nothing about the
 * account.
 */
export function AddEmailForm({ forgotHref, loginHref }: { forgotHref: string; loginHref: string }) {
  const t = useTranslations("confirmEmail");
  const tAccount = useTranslations("account");
  const tAuth = useTranslations("auth");
  const token = useLinkToken();
  const { state, dispatch, pending, onSubmit, onInput, errors } = useKeptForm<AddEmailState>(
    safeAction(addEmailWithNumber, () => ({ status: "error" }), reloadWithToken),
    { status: "idle" },
  );
  if (state.status === "done") {
    return (
      <ConfirmResult
        variant="success"
        action={<ButtonLink href={forgotHref}>{t("addChoosePassword")}</ButtonLink>}
      >
        {t("addDone")}
      </ConfirmResult>
    );
  }
  // No link at all: most likely "back" after the email was added, which this page cannot know.
  if (token === "") {
    return (
      <ConfirmResult
        variant="info"
        action={<ButtonLink href={loginHref}>{tAuth("signIn")}</ButtonLink>}
      >
        {t("addNoLink")}
      </ConfirmResult>
    );
  }
  if (token !== null && !isStaffEmailToken(token)) {
    return (
      <Alert variant="error" live>
        {t("invalid")}
      </Alert>
    );
  }
  // Not while a retry runs: gone and back again, the same answer is read out a second time.
  const shown: AddEmailState = pending ? { status: "idle" } : state;
  return (
    <form
      data-testid="add-email-form"
      action={dispatch}
      onSubmit={onSubmit}
      onInput={onInput}
      noValidate
      className="flex flex-col gap-4"
    >
      <input type="hidden" name="token" value={token ?? ""} />
      <PhoneInput
        dial
        label={tAuth("phone")}
        name="phone"
        required
        invalidMessage={tAuth("phoneInvalid")}
        error={errors.phone ? tAuth("phoneInvalid") : undefined}
      />
      {shown.status === "refused" ? (
        <Alert variant="error" live>
          {t("addRefused")}
        </Alert>
      ) : shown.status === "taken" ? (
        <Alert variant="error" live>
          {t("addTaken")}
        </Alert>
      ) : shown.status === "rate" ? (
        <Alert variant="warning" live>
          {t("rate", { minutes: shown.minutes })}
        </Alert>
      ) : shown.status === "error" ? (
        <Alert variant="error" live>
          {tAccount("saveError")}
        </Alert>
      ) : null}
      <noscript>
        <Alert variant="warning">{t("addNoScript")}</Alert>
      </noscript>
      {/* While it runs `loading` stops a second press; not `disabled`, which drops the focus. */}
      <Button type="submit" loading={pending} disabled={!token} className="self-start">
        {t("addButton")}
      </Button>
    </form>
  );
}

/**
 * The page both kinds of email link open, /account/confirm-email: an email change (issue 789) or
 * confirm your email (issue 1588). The link carries the token in the fragment (`#token=…`), which
 * no server, log or referrer sees; it is read here, taken out of the address bar, and sent only
 * when the customer presses the button (a POST), so link scanners and prefetching cannot use it
 * up. The page itself does not say which kind it is: only the backend knows, once it is used.
 */
export function ConfirmEmailForm({ profileHref }: { profileHref: string }) {
  const t = useTranslations("account");
  const tAuth = useTranslations("auth");
  const tConfirm = useTranslations("confirmEmail");
  const token = useLinkToken();
  const [state, action, pending] = useActionState<EmailConfirmState, FormData>(
    safeAction(confirmEmail, () => ({ status: "error" }), reloadWithToken),
    {
      status: "idle",
    },
  );

  const toProfile = <ButtonLink href={profileHref}>{t("backToProfile")}</ButtonLink>;
  if (state.status === "changed" || state.status === "confirmed") {
    return (
      <ConfirmResult variant="success" action={toProfile}>
        {state.status === "changed"
          ? t("emailConfirmed")
          : tConfirm(state.holder ? "done" : "doneSignedOut")}
      </ConfirmResult>
    );
  }
  if (state.status === "other") {
    return (
      <ConfirmResult variant="success" action={toProfile}>
        {tConfirm("doneOther")}
      </ConfirmResult>
    );
  }
  if (state.status === "already") {
    return (
      <ConfirmResult variant="info" action={toProfile}>
        {tConfirm("doneAlready", { email: state.email })}
      </ConfirmResult>
    );
  }
  if (state.status === "expired") {
    return (
      <ConfirmResult
        variant="error"
        action={
          state.resend ? (
            <>
              <p className="text-body wrap-anywhere text-fg-secondary">
                {tConfirm("resendTo", { email: state.resend })}
              </p>
              <SendConfirmLink next={profileHref} />
            </>
          ) : (
            toProfile
          )
        }
      >
        {t("emailConfirmExpired")}
      </ConfirmResult>
    );
  }
  if (state.status === "invalid" || (token !== null && !isEmailToken(token))) {
    return (
      <ConfirmResult variant="error" action={toProfile}>
        {tConfirm("invalid")}
      </ConfirmResult>
    );
  }

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="token" value={token ?? ""} />
      <p className="text-body text-fg-secondary">{t("emailConfirmIntro")}</p>
      {state.status === "taken" ? (
        <Alert variant="error" live>
          {t("emailTaken")}
        </Alert>
      ) : state.status === "rate" ? (
        <Alert variant="warning" live>
          {tAuth("rate", { minutes: state.minutes })}
        </Alert>
      ) : state.status === "error" ? (
        <Alert variant="error" live>
          {tConfirm("failed")}
        </Alert>
      ) : null}
      <Button type="submit" loading={pending} disabled={!token} className="self-start">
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
    safeAction(connectGoogleWithPassword, () => ({ status: "error" }), keepTyped),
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

/** "Delete account" on Profile & Security (issue 223): the password, then a request to staff. */
export function DeleteAccountForm({ locale }: { locale: "en" | "bn" }) {
  const t = useTranslations("account");
  const tAuth = useTranslations("auth");
  const [state, action, pending] = useActionState<DeletionRequestState, FormData>(
    safeAction(requestAccountDeletion, () => ({ status: "error" }), keepTyped),
    { status: "idle" },
  );
  return (
    <form action={action} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="locale" value={locale} />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Input
          label={t("currentPassword")}
          name="current_password"
          type="password"
          autoComplete="current-password"
          required
          error={
            state.status === "invalid"
              ? tAuth("required")
              : state.status === "wrong"
                ? t("currentPasswordWrong")
                : undefined
          }
        />
      </div>
      {state.status === "rate" || state.status === "error" ? (
        <Alert variant={state.status === "rate" ? "warning" : "error"} live>
          {t(state.status === "rate" ? "deletionRate" : "deletionFailed")}
        </Alert>
      ) : null}
      <Button
        type="submit"
        variant="secondary"
        loading={pending}
        disabled={pending}
        className="self-start"
      >
        {t("deletionSend")}
      </Button>
    </form>
  );
}
