"use client";

import { Alert, Button, ButtonLink, Checkbox, cx, Input, PhoneInput } from "@technova/ui";
import { IconTruck } from "@technova/ui/icons";
import { useLocale, useTranslations } from "next-intl";
import { startTransition, useActionState, useEffect, useState, type FormEvent } from "react";
import { localePath } from "../../i18n/alternates.ts";
import { Link } from "../../i18n/navigation.ts";
import {
  register,
  requestReset,
  resetPassword,
  signIn,
  type ForgotState,
  type LoginState,
  type RegisterState,
  type ResetState,
} from "../../lib/actions/auth.ts";
import {
  parseForgot,
  parseLogin,
  parseRegister,
  parseReset,
  type FieldError,
} from "../../lib/auth.ts";
import { routes } from "../../lib/routes.ts";

// Sign-in forms (#214-#216; F-21c 252:47619, F-22c 252:48073, F-24c 252:48953, M13 135:508,
// M15 135:586). Need the "auth" messages in a NextIntlClientProvider.

type Parse = (f: FormData) => { ok: true } | { ok: false; errors: Record<string, FieldError> };

/**
 * Submit through the server action after the same checks in the browser. Uses onSubmit (not the
 * form action) so React does not clear what the shopper typed when the server says no, and
 * ignores a second submit while one is running. `action` still works without JavaScript.
 */
function useAuthForm<S extends { status: string }>(
  action: (prev: S, form: FormData) => Promise<S>,
  initial: S,
  parse: Parse,
) {
  const [state, dispatch, pending] = useActionState<S, FormData>(action, initial as Awaited<S>);
  const [local, setLocal] = useState<Record<string, FieldError> | null>(null);
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pending) return;
    const form = e.currentTarget;
    const fd = new FormData(form);
    const parsed = parse(fd);
    if (!parsed.ok) {
      setLocal(parsed.errors);
      const first = Object.keys(parsed.errors)[0];
      form.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      return;
    }
    setLocal(null);
    startTransition(() => dispatch(fd));
  };
  const server =
    "errors" in state ? (state as unknown as { errors: Record<string, FieldError> }).errors : {};
  return { state, dispatch, pending, onSubmit, errors: local ?? server };
}

function useErrorText() {
  const t = useTranslations("auth");
  return (e: FieldError | undefined, kind: "phone" | "email" | "text" | "password" = "text") => {
    if (!e) return undefined;
    if (e === "required") return t("required");
    if (e === "weak") return t("passwordWeak");
    if (e === "mismatch") return t("mismatch");
    return kind === "phone" ? t("phoneInvalid") : t("emailInvalid");
  };
}

function Failure({ children }: { children: string | null }) {
  return children ? (
    <Alert variant="error" live>
      {children}
    </Alert>
  ) : null;
}

const linkClass =
  "font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring";

export function LoginForm({ next, phone }: { next: string; phone?: string | undefined }) {
  const t = useTranslations("auth");
  const err = useErrorText();
  const [by, setBy] = useState<"phone" | "email">("phone");
  const f = useAuthForm<LoginState>(signIn, { status: "idle" }, parseLogin);
  const failure =
    f.state.status === "denied"
      ? t("denied")
      : f.state.status === "rate"
        ? t("rate", { minutes: String(f.state.minutes) })
        : f.state.status === "error"
          ? t("error")
          : null;
  return (
    <form action={f.dispatch} onSubmit={f.onSubmit} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="next" value={next} />
      <fieldset className="grid grid-cols-2 gap-1 rounded-lg bg-surface-page p-1">
        <legend className="sr-only">{t("signInWith")}</legend>
        {(["phone", "email"] as const).map((v) => (
          <label
            key={v}
            className={cx(
              "flex min-h-11 cursor-pointer items-center justify-center rounded-md text-body font-semibold lg:min-h-10",
              "has-focus-visible:outline-2 has-focus-visible:outline-focus-ring",
              by === v ? "bg-surface-card text-fg-primary shadow-card" : "text-fg-secondary",
            )}
          >
            <input
              type="radio"
              name="by"
              value={v}
              checked={by === v}
              onChange={() => setBy(v)}
              className="sr-only"
            />
            {v === "phone" ? t("byPhone") : t("byEmail")}
          </label>
        ))}
      </fieldset>
      {by === "phone" ? (
        <PhoneInput
          key="phone"
          label={t("phone")}
          name="identifier"
          defaultValue={phone}
          required
          error={err(f.errors.identifier, "phone")}
        />
      ) : (
        <Input
          key="email"
          label={t("email")}
          name="identifier"
          type="email"
          autoComplete="email"
          required
          error={err(f.errors.identifier, "email")}
        />
      )}
      <Input
        label={t("password")}
        name="password"
        type="password"
        autoComplete="current-password"
        required
        error={err(f.errors.password)}
      />
      <Failure>{failure}</Failure>
      <Button type="submit" size="lg" block loading={f.pending}>
        {t("signIn")}
      </Button>
      <Link href={routes.forgotPassword} className={cx(linkClass, "tap-target self-end text-body")}>
        {t("forgot")}
      </Link>
      <Link
        href={routes.trackOrder}
        className={cx(
          "flex items-center gap-2 rounded-lg bg-surface-page px-3.5 py-3 text-body font-medium text-fg-primary",
          "hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring",
        )}
      >
        <IconTruck size={18} className="shrink-0 text-fg-secondary" />
        <span className="flex-1">{t("trackOrder")}</span>
        <span aria-hidden className="font-semibold text-brand-primary-text">
          →
        </span>
      </Link>
    </form>
  );
}

export function RegisterForm({ next }: { next: string }) {
  const t = useTranslations("auth");
  const err = useErrorText();
  const f = useAuthForm<RegisterState>(register, { status: "idle" }, parseRegister);
  const taken = f.state.status === "taken" ? f.state.phone : null;
  const failure =
    f.state.status === "rate"
      ? t("rate", { minutes: String(f.state.minutes) })
      : f.state.status === "error"
        ? t("error")
        : null;
  return (
    <form action={f.dispatch} onSubmit={f.onSubmit} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="next" value={next} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Input
          label={t("firstName")}
          name="first_name"
          autoComplete="given-name"
          required
          error={err(f.errors.first_name)}
        />
        <Input label={t("lastName")} name="last_name" autoComplete="family-name" />
      </div>
      <PhoneInput
        label={t("phone")}
        name="phone"
        required
        helper={t("phoneHelp")}
        error={err(f.errors.phone, "phone")}
      />
      {taken ? (
        <Alert
          variant="error"
          live
          action={
            <Link
              href={{ pathname: routes.login, query: { phone: taken, next } }}
              className={linkClass}
            >
              {t("signInInstead")}
            </Link>
          }
        >
          {t("taken")}
        </Alert>
      ) : null}
      <Input
        label={t("emailOptional")}
        name="email"
        type="email"
        autoComplete="email"
        helper={t("emailHelp")}
        error={err(f.errors.email, "email")}
      />
      <Input
        label={t("password")}
        name="password"
        type="password"
        autoComplete="new-password"
        required
        helper={t("passwordHelp")}
        error={err(f.errors.password, "password")}
      />
      <div className="flex flex-col gap-1">
        <Checkbox
          name="terms"
          aria-invalid={f.errors.terms ? true : undefined}
          label={t.rich("terms", {
            // New tab: reading the terms must not lose the filled-in form.
            terms: (c) => (
              <Link href={routes.terms} target="_blank" className="underline">
                {c}
              </Link>
            ),
            privacy: (c) => (
              <Link href={routes.privacy} target="_blank" className="underline">
                {c}
              </Link>
            ),
          })}
        />
        {f.errors.terms ? (
          <p className="text-caption text-status-danger-text">{t("termsRequired")}</p>
        ) : null}
      </div>
      <Failure>{failure}</Failure>
      <Button type="submit" size="lg" block loading={f.pending}>
        {t("submitRegister")}
      </Button>
    </form>
  );
}

export function ForgotForm() {
  const t = useTranslations("auth");
  const locale = useLocale();
  const err = useErrorText();
  const f = useAuthForm<ForgotState>(requestReset, { status: "idle" }, parseForgot);
  if (f.state.status === "sent") {
    return (
      <Alert variant="success" live>
        {t("sent")}
      </Alert>
    );
  }
  const failure =
    f.state.status === "rate"
      ? t("rate", { minutes: String(f.state.minutes) })
      : f.state.status === "error"
        ? t("error")
        : null;
  return (
    <form action={f.dispatch} onSubmit={f.onSubmit} noValidate className="flex flex-col gap-4">
      {/* The reset email and its link come in this language. */}
      <input type="hidden" name="locale" value={locale} />
      <Input
        label={t("email")}
        name="email"
        type="email"
        autoComplete="email"
        required
        error={err(f.errors.email, "email")}
      />
      <Failure>{failure}</Failure>
      <Button type="submit" size="lg" block loading={f.pending}>
        {t("sendLink")}
      </Button>
    </form>
  );
}

export function ResetForm({ token }: { token: string }) {
  const t = useTranslations("auth");
  const locale = useLocale();
  const err = useErrorText();
  // The token is read (it is in the form): take it out of the address bar and history, so it is
  // not copied, shared or bookmarked with the URL.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("token")) return;
    url.searchParams.delete("token");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }, []);
  const f = useAuthForm<ResetState>(resetPassword, { status: "idle" }, (fd) => {
    const r = parseReset(fd);
    // A missing token is the server's "expired" answer, not a field error.
    return r.ok || r.errors.token ? { ok: true } : r;
  });
  if (f.state.status === "done") {
    return (
      <div className="flex flex-col gap-4">
        <Alert variant="success" live>
          {t("done")}
        </Alert>
        <ButtonLink href={localePath(routes.login, locale)} size="lg" block>
          {t("signIn")}
        </ButtonLink>
      </div>
    );
  }
  // No token in the link (opened without one): the form could only fail, so say so now.
  if (f.state.status === "expired" || !token) {
    return (
      <div className="flex flex-col gap-4">
        <Alert variant="error" live>
          {t("expired")}
        </Alert>
        <Link href={routes.forgotPassword} className={linkClass}>
          {t("requestNew")}
        </Link>
      </div>
    );
  }
  return (
    <form action={f.dispatch} onSubmit={f.onSubmit} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="token" value={token} />
      <Input
        label={t("newPassword")}
        name="password"
        type="password"
        autoComplete="new-password"
        required
        helper={t("passwordHelp")}
        error={err(f.errors.password, "password")}
      />
      <Input
        label={t("confirm")}
        name="confirm"
        type="password"
        autoComplete="new-password"
        required
        error={err(f.errors.confirm)}
      />
      <Failure>
        {f.state.status === "rate"
          ? t("rate", { minutes: String(f.state.minutes) })
          : f.state.status === "error"
            ? t("error")
            : null}
      </Failure>
      <Button type="submit" size="lg" block loading={f.pending}>
        {t("savePassword")}
      </Button>
    </form>
  );
}
