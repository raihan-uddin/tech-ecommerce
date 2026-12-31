"use client";

import { LOCK_REQUEST_CONTACT } from "@technova/clients/builder-security";
import { Alert, Input, PhoneInput } from "@technova/ui";
import { useLocale, useTranslations } from "next-intl";
import type { FieldError } from "../../lib/demand.ts";
import { Turnstile } from "../Turnstile.tsx";

/**
 * Name and mobile for a lock that is out of stock (issue 609), with what they are used for, inside
 * the form that adds the package or accepts its quotation. Needs the "builder" messages.
 */
export function LockContactFields({
  errors,
  problem,
  reset,
}: {
  errors: Partial<Record<string, FieldError>>;
  /** The request was refused: the bot check, or too many requests. */
  problem?: "bot" | "limited" | undefined;
  /** The form's action state: each new value gets a fresh bot-check token. */
  reset: unknown;
}) {
  const t = useTranslations("builder");
  const locale = useLocale();
  const err = (field: string) =>
    errors[field] === "phone"
      ? t("leadErrorPhone")
      : errors[field]
        ? t("leadErrorRequired")
        : undefined;
  return (
    <div className="flex flex-col gap-3" data-testid="lock-contact">
      <p className="text-body text-fg-primary">{LOCK_REQUEST_CONTACT[locale]}</p>
      <div className="grid gap-3 md:grid-cols-2">
        <Input
          compact
          name="name"
          autoComplete="name"
          maxLength={120}
          required
          label={t("leadName")}
          error={err("name")}
        />
        <PhoneInput
          compact
          name="phone"
          required
          label={t("leadPhone")}
          invalidMessage={t("leadErrorPhone")}
          error={err("phone")}
        />
      </div>
      {problem ? (
        <Alert variant="error" live>
          {t(problem === "bot" ? "leadBot" : "leadLimited")}
        </Alert>
      ) : null}
      <Turnstile reset={reset} />
    </div>
  );
}
