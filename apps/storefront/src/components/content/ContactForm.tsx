"use client";

import { Alert, Button, cx, Input, PhoneInput } from "@technova/ui";
import { useLocale, useTranslations } from "next-intl";
import { useActionState, useId } from "react";
import { sendContact, type ContactState } from "../../lib/actions/contact.ts";
import { CONTACT_LIMITS, type ContactError } from "../../lib/contact.ts";

// Contact page form (#248, Figma F-42 252:58318, single column on phones). Sends one message to
// the shop's staff by email through POST /store/contact (server action, rate-limited per IP,
// honeypot). Strings come from the "contact" messages.

const IDLE: ContactState = { status: "idle" };

export function ContactForm({ hotline }: { hotline?: string }) {
  const t = useTranslations("contact");
  const locale = useLocale();
  const messageId = useId();
  const [state, action, pending] = useActionState(sendContact, IDLE);

  const text: Record<ContactError, string> = {
    required: t("errorRequired"),
    email: t("errorEmail"),
    phone: t("errorPhone"),
    reach: t("errorReach"),
    short: t("errorShort"),
  };
  const err = (field: string) => {
    const e = state.errors?.[field];
    return e ? text[e] : undefined;
  };

  if (state.status === "sent") {
    return (
      <Alert variant="success" live title={t("sentTitle")}>
        {t("sentText")}
      </Alert>
    );
  }

  const messageError = err("message");
  return (
    <form
      action={action}
      noValidate
      aria-labelledby="contact-form-title"
      className="flex flex-col gap-4"
    >
      <h2 id="contact-form-title" className="text-h2 text-fg-primary">
        {t("title")}
      </h2>
      <p className="text-body text-fg-secondary">{t("intro")}</p>
      <input type="hidden" name="locale" value={locale} />
      {/* Honeypot: people and assistive tech never reach it; bots that fill every field are dropped. */}
      <input
        type="text"
        name="website"
        tabIndex={-1}
        autoComplete="off"
        aria-hidden
        className="sr-only"
      />
      <div className="grid gap-4 md:grid-cols-2">
        <Input
          name="name"
          autoComplete="name"
          required
          maxLength={CONTACT_LIMITS.name}
          label={t("name")}
          error={err("name")}
        />
        <PhoneInput name="phone" label={t("phone")} error={err("phone")} />
        <Input
          name="email"
          type="email"
          autoComplete="email"
          maxLength={CONTACT_LIMITS.email}
          label={t("email")}
          error={err("email")}
        />
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${messageId}-topic`} className="text-body font-medium text-fg-primary">
            {t("topic")}
          </label>
          <select
            id={`${messageId}-topic`}
            name="topic"
            defaultValue=""
            className="min-h-12 w-full rounded-input border border-line-strong bg-surface-card px-3.5 text-body text-fg-primary outline-none focus-visible:border-brand-primary focus-visible:shadow-focus"
          >
            <option value="">{t("topic")}</option>
            <option value={t("topicOrder")}>{t("topicOrder")}</option>
            <option value={t("topicProduct")}>{t("topicProduct")}</option>
            <option value={t("topicWarranty")}>{t("topicWarranty")}</option>
            <option value={t("topicOther")}>{t("topicOther")}</option>
          </select>
        </div>
      </div>
      <Input
        name="order_number"
        maxLength={CONTACT_LIMITS.order}
        label={t("orderNumber")}
        helper={t("orderNumberHelp")}
      />
      <div className="flex flex-col gap-1.5">
        <label htmlFor={messageId} className="text-body font-medium text-fg-primary">
          {t("message")}
        </label>
        <textarea
          id={messageId}
          name="message"
          required
          rows={6}
          maxLength={CONTACT_LIMITS.message}
          aria-invalid={messageError ? true : undefined}
          aria-describedby={messageError ? `${messageId}-error` : undefined}
          className={cx(
            "w-full rounded-input bg-surface-card px-3.5 py-3 text-body text-fg-primary outline-none placeholder:text-fg-muted focus-visible:shadow-focus",
            messageError
              ? "border-2 border-status-danger"
              : "border border-line-strong focus-visible:border-brand-primary",
          )}
        />
        {messageError ? (
          <p
            id={`${messageId}-error`}
            role="alert"
            className="text-caption text-status-danger-text"
          >
            {messageError}
          </p>
        ) : null}
      </div>
      {state.status === "failed" ? (
        <Alert variant="error" live>
          {t("failed")}
        </Alert>
      ) : null}
      {state.status === "unavailable" ? (
        <Alert variant="error" live>
          {hotline ? t("unavailable", { hotline }) : t("unavailableNoHotline")}
        </Alert>
      ) : null}
      {state.status === "limited" ? (
        <Alert variant="error" live>
          {t("limited")}
        </Alert>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <label
          htmlFor={`${messageId}-file`}
          className="flex min-h-12 cursor-pointer items-center rounded-input border border-dashed border-line-strong px-3.5 text-body text-fg-secondary"
        >
          {t("attach")}
        </label>
        <input id={`${messageId}-file`} type="file" className="sr-only" />
        <p className="text-caption text-fg-secondary">{t("attachNote")}</p>
      </div>
      <div>
        <Button type="submit" size="lg" loading={pending}>
          {t("submit")}
        </Button>
      </div>
    </form>
  );
}
