"use client";

import { Alert, Button, ButtonLink, Checkbox, cx, Input, PhoneInput } from "@technova/ui";
import { IconEye, IconTruck } from "@technova/ui/icons";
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
import { keepTyped, safeAction } from "../../lib/safe-action.ts";
import {
  parseForgot,
  parseLogin,
  parseRegister,
  parseReset,
  type FieldError,
} from "../../lib/auth.ts";
import { routes } from "../../lib/routes.ts";
import { Turnstile } from "../Turnstile.tsx";

// Sign-in forms (#214-#216; F-21c 252:47619, F-22c 252:48073, F-24c 252:48953, M13 135:508,
// M15 135:586). Need the "auth" messages in a NextIntlClientProvider.

/** Every form here has this state. */
const FAILED = { status: "error" };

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
  const [state, dispatch, pending] = useActionState<S, FormData>(
    safeAction(action, () => FAILED as unknown as S, keepTyped),
    initial as Awaited<S>,
  );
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

/** Four bars from what was typed. The rule itself stays "10 characters, with a number". */
function passwordScore(value: string): 0 | 1 | 2 | 3 | 4 {
  if (!value) return 0;
  const long = value.length >= 10;
  const digit = /\d/.test(value);
  if (long && digit) return 4;
  if (long) return 3;
  if (value.length >= 6) return 2;
  return 1;
}

const segmentFill = {
  1: "bg-status-danger",
  2: "bg-status-warning",
  3: "bg-brand-primary",
  4: "bg-status-success",
} as const;

function PasswordMeter({ value }: { value: string }) {
  const t = useTranslations("auth");
  const score = passwordScore(value);
  const word =
    score === 1
      ? t("strengthWeak")
      : score === 2
        ? t("strengthFair")
        : score === 3
          ? t("strengthGood")
          : score === 4
            ? t("strengthStrong")
            : null;
  return (
    <span className="flex flex-col gap-2">
      <span className="flex w-full gap-1" aria-hidden>
        {[0, 1, 2, 3].map((i) => (
          <span
            key={i}
            className={cx(
              "h-meter min-w-0 flex-1 rounded-full",
              i < score ? segmentFill[score as 1 | 2 | 3 | 4] : "bg-line-default",
            )}
          />
        ))}
      </span>
      <span>{word ? `${word} · ${t("passwordHelp")}` : t("passwordHelp")}</span>
    </span>
  );
}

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
        : f.state.status === "unfinished"
          ? t("unfinished")
          : f.state.status === "error"
            ? t("error")
            : null;
  return (
    <form action={f.dispatch} onSubmit={f.onSubmit} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="next" value={next} />
      <fieldset className="grid grid-cols-2 gap-1 rounded-full bg-surface-page p-1">
        <legend className="sr-only">{t("signInWith")}</legend>
        {(["phone", "email"] as const).map((v) => (
          <label
            key={v}
            className={cx(
              "flex min-h-11 cursor-pointer items-center justify-center rounded-full text-body font-semibold",
              "has-focus-visible:outline-2 has-focus-visible:outline-focus-ring",
              by === v ? "bg-surface-card text-fg-primary shadow-card" : "text-fg-muted",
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
          size="lg"
          dial
          label={t("phone")}
          name="identifier"
          defaultValue={phone}
          required
          helper={t("phoneExample")}
          invalidMessage={t("phoneInvalid")}
          error={err(f.errors.identifier, "phone")}
        />
      ) : (
        <Input
          key="email"
          size="lg"
          label={t("email")}
          name="identifier"
          type="email"
          autoComplete="email"
          required
          error={err(f.errors.identifier, "email")}
        />
      )}
      <Input
        size="lg"
        label={t("password")}
        name="password"
        type="password"
        autoComplete="current-password"
        required
        error={err(f.errors.password)}
      />
      <Link
        href={routes.forgotPassword}
        className="inline-flex min-h-11 items-center self-end text-body font-semibold text-fg-secondary hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
      >
        {t("forgot")}
      </Link>
      <Failure>{failure}</Failure>
      <Button type="submit" size="xl" block loading={f.pending} className="shadow-auth">
        {t("signIn")}
      </Button>
      <Link
        href={routes.trackOrder}
        className={cx(
          "flex min-h-11 items-center gap-2 rounded-xl bg-surface-page px-3.5 py-3 text-body font-medium text-fg-primary",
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

export function RegisterForm({
  next,
  legalLinks,
}: {
  next: string;
  /** Whether the shop has the page to link to; without it the words stand alone (issue 1981). */
  legalLinks: { terms: boolean; privacy: boolean };
}) {
  const t = useTranslations("auth");
  const locale = useLocale();
  const err = useErrorText();
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const f = useAuthForm<RegisterState>(register, { status: "idle" }, parseRegister);
  const tBot = useTranslations("turnstile");
  // While a retry runs the last answer is not shown: it would say that the retry failed too.
  const state: RegisterState = f.pending ? { status: "idle" } : f.state;
  const taken = state.status === "taken" ? state.phone : null;
  const failure =
    state.status === "rate"
      ? t("rate", { minutes: String(state.minutes) })
      : state.status === "error"
        ? t("error")
        : state.status === "bot"
          ? tBot("failed")
          : null;
  return (
    <form action={f.dispatch} onSubmit={f.onSubmit} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="next" value={next} />
      <input type="hidden" name="locale" value={locale} />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-3">
        <Input
          size="lg"
          label={t("firstName")}
          name="first_name"
          autoComplete="given-name"
          required
          error={err(f.errors.first_name)}
        />
        <Input size="lg" label={t("lastName")} name="last_name" autoComplete="family-name" />
      </div>
      <PhoneInput
        size="lg"
        dial
        label={t("phone")}
        name="phone"
        required
        helper={t("phoneHelp")}
        invalidMessage={t("phoneInvalid")}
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
              {t("signInInstead")} <span aria-hidden>→</span>
            </Link>
          }
        >
          {t("taken")}
        </Alert>
      ) : null}
      <Input
        size="lg"
        label={t("emailOptional")}
        name="email"
        type="email"
        autoComplete="email"
        helper={t("emailHelp")}
        error={err(f.errors.email, "email")}
      />
      {state.status === "emailTaken" ? (
        <Alert
          variant="error"
          live
          action={
            <span className="flex flex-wrap gap-x-4">
              <Link href={{ pathname: routes.login, query: { next } }} className={linkClass}>
                {t("signIn")} <span aria-hidden>→</span>
              </Link>
              <Link href={routes.forgotPassword} className={linkClass}>
                {t("forgot")}
              </Link>
            </span>
          }
        >
          {t("emailTaken")}
        </Alert>
      ) : null}
      <Input
        size="lg"
        label={t("password")}
        name="password"
        type={showPassword ? "text" : "password"}
        autoComplete="new-password"
        required
        helper={<PasswordMeter value={password} />}
        error={err(f.errors.password, "password")}
        onChange={(e) => setPassword(e.target.value)}
        suffix={
          <button
            type="button"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-fg-secondary focus-visible:outline-2 focus-visible:outline-focus-ring"
            aria-label={showPassword ? t("hidePassword") : t("showPassword")}
            onClick={() => setShowPassword((v) => !v)}
          >
            <IconEye size={20} />
          </button>
        }
      />
      <div className="flex flex-col gap-1">
        <Checkbox
          name="terms"
          aria-invalid={f.errors.terms ? true : undefined}
          label={t.rich("terms", {
            // New tab: reading the terms must not lose the filled-in form.
            terms: (c) =>
              legalLinks.terms ? (
                <Link href={routes.terms} target="_blank" className="underline">
                  {c}
                </Link>
              ) : (
                c
              ),
            privacy: (c) =>
              legalLinks.privacy ? (
                <Link href={routes.privacy} target="_blank" className="underline">
                  {c}
                </Link>
              ) : (
                c
              ),
          })}
        />
        {f.errors.terms ? (
          <p className="text-caption text-status-danger-text">{t("termsRequired")}</p>
        ) : null}
      </div>
      <Failure>{failure}</Failure>
      {/* In flow: a pinned bar covers the password field and the site's bottom nav. */}
      <div className="max-md:flex max-md:min-h-auth-bar max-md:items-center">
        <div className="w-full">
          <Turnstile reset={f.state} />
          <Button type="submit" size="xl" block loading={f.pending} className="shadow-auth">
            {t("submitRegister")}
          </Button>
        </div>
      </div>
    </form>
  );
}

export function ForgotForm() {
  const t = useTranslations("auth");
  const locale = useLocale();
  const err = useErrorText();
  const tBot = useTranslations("turnstile");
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
        : f.state.status === "bot"
          ? tBot("failed")
          : null;
  return (
    <form action={f.dispatch} onSubmit={f.onSubmit} noValidate className="flex flex-col gap-4">
      {/* The reset email and its link come in this language. */}
      <input type="hidden" name="locale" value={locale} />
      <Input
        size="lg"
        label={t("email")}
        name="email"
        type="email"
        autoComplete="email"
        required
        error={err(f.errors.email, "email")}
      />
      <Failure>{failure}</Failure>
      <div>
        <Turnstile reset={f.state} />
        <Button type="submit" size="xl" block loading={f.pending} className="shadow-auth">
          {t("sendLink")}
        </Button>
      </div>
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
  if (f.state.status === "expired" || f.state.status === "unfinished" || !token) {
    return (
      <div className="flex flex-col gap-4">
        <Alert variant="error" live>
          {t(f.state.status === "unfinished" ? "unfinished" : "expired")}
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
