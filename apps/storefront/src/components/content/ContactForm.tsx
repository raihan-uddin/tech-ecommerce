"use client";

import { Alert, Button, cx, Input, PhoneInput, Select, useKeptForm } from "@technova/ui";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useState, type ChangeEvent } from "react";
import { sendContact, type ContactState } from "../../lib/actions/contact.ts";
import { keepTyped, safeAction } from "../../lib/safe-action.ts";
import {
  CONTACT_LIMITS,
  MAX_CONTACT_ATTACHMENT_BYTES,
  type ContactError,
} from "../../lib/contact.ts";
import { Turnstile } from "../Turnstile.tsx";
import { track } from "../analytics/track.ts";

// Contact page form (#248, Figma F-42 252:58318, single column on phones). Sends one message to
// the shop's staff by email through POST /store/contact (server action, rate-limited per IP,
// honeypot). Strings come from the "contact" messages.

const IDLE: ContactState = { status: "idle" };

export function ContactForm({ hotline }: { hotline?: string }) {
  const t = useTranslations("contact");
  const tBot = useTranslations("turnstile");
  const locale = useLocale();
  const messageId = useId();
  const fileId = useId();
  const [fileError, setFileError] = useState<string | undefined>();
  const { state, dispatch, pending, onSubmit, onInput, errors } = useKeptForm(
    safeAction(sendContact, () => ({ status: "failed" }), keepTyped),
    IDLE,
  );
  // GA4 generate_lead (issue 552): a message the shop received. Nothing the shopper typed is sent.
  useEffect(() => {
    if (state.status === "sent") track("generate_lead", { lead_source: "contact" });
  }, [state]);

  const text: Record<ContactError, string> = {
    required: t("errorRequired"),
    email: t("errorEmail"),
    phone: t("errorPhone"),
    reach: t("errorReach"),
    short: t("errorShort"),
    fileSize: t("errorFileSize"),
    fileType: t("errorFileType"),
  };
  const err = (field: string) => {
    const e = errors[field];
    return e ? text[e] : undefined;
  };

  if (state.status === "sent") {
    return (
      <Alert variant="success" live title={t("sentTitle")}>
        {state.ticket ? t("sentTicket", { ticket: state.ticket }) : t("sentText")}
      </Alert>
    );
  }

  const onFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file || file.size === 0) {
      setFileError(undefined);
      return;
    }
    if (file.size > MAX_CONTACT_ATTACHMENT_BYTES) {
      event.target.value = "";
      setFileError(t("errorFileSize"));
      return;
    }
    setFileError(undefined);
  };

  const messageError = err("message");
  return (
    <form
      action={dispatch}
      onSubmit={onSubmit}
      onInput={onInput}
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
        <PhoneInput
          name="phone"
          label={t("phone")}
          invalidMessage={t("errorPhone")}
          error={err("phone")}
        />
        <Input
          name="email"
          type="email"
          autoComplete="email"
          maxLength={CONTACT_LIMITS.email}
          label={t("email")}
          error={err("email")}
        />
        <Select
          name="topic"
          defaultValue=""
          label={t("topic")}
          placeholder={t("topic")}
          options={[
            { value: "order", label: t("topicOrder") },
            { value: "product", label: t("topicProduct") },
            { value: "warranty", label: t("topicWarranty") },
            { value: "other", label: t("topicOther") },
          ]}
        />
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
      <div className="flex flex-col gap-1.5">
        <label htmlFor={fileId} className="text-body font-medium text-fg-primary">
          {t("attachment")}
        </label>
        <input
          id={fileId}
          name="attachment"
          type="file"
          accept="image/png,image/jpeg,image/webp,application/pdf"
          onChange={onFile}
          aria-invalid={fileError || err("attachment") ? true : undefined}
          aria-describedby={
            fileError || err("attachment") ? `${fileId}-help ${fileId}-error` : `${fileId}-help`
          }
          className={cx(
            "w-full rounded-input border border-dashed bg-surface-card px-3.5 py-3 text-body text-fg-primary outline-none focus-visible:shadow-focus",
            fileError || err("attachment")
              ? "border-2 border-status-danger"
              : "border-line-strong focus-visible:border-brand-primary",
          )}
        />
        <p id={`${fileId}-help`} className="text-caption text-fg-muted">
          {t("attachmentHelp")}
        </p>
        {fileError || err("attachment") ? (
          <p id={`${fileId}-error`} role="alert" className="text-caption text-status-danger-text">
            {fileError || err("attachment")}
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
      {state.status === "bot" ? (
        <Alert variant="error" live>
          {tBot("failed")}
        </Alert>
      ) : null}
      <div>
        <Turnstile reset={state} />
        <Button type="submit" size="lg" loading={pending}>
          {t("submit")}
        </Button>
      </div>
    </form>
  );
}
