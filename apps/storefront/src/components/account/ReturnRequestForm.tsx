"use client";

import { Alert, Button, ButtonLink, Checkbox, Select } from "@technova/ui";
import { useTranslations } from "next-intl";
import { useActionState, useId } from "react";
import type { ReturnRequestState } from "../../lib/actions/account.ts";
import { keepTyped, safeAction } from "../../lib/safe-action.ts";

// Return request form (issue 230). Its Figma frame (M23 136:846) was not available when this was
// built, so it is a plain form made of existing packages/ui fields: tick the items (with a
// quantity when more than one unit can go back), choose a reason, add an optional note. Design
// check pending (issue 1609). The backend decides again on submit; its refusal is shown here.
// Needs the "returnRequest" messages in a NextIntlClientProvider.

const NOTE_MAX = 500;

export function ReturnRequestForm({
  locale,
  items,
  reasons,
  backHref,
  policyHref,
  policyCondition,
  request,
}: {
  locale: "en" | "bn";
  items: { id: string; title: string; returnable_quantity: number }[];
  /** The reasons, already in the page's language. */
  reasons: { id: string; label: string }[];
  backHref: string;
  /** The shop's own policy page (warranty and returns): its conditions are never in this template. */
  policyHref?: string;
  /** One condition of that page, in the shop's own words (its front matter `return_form_note`). */
  policyCondition?: string;
  /** A server action bound to the order. */
  request: (prev: ReturnRequestState, form: FormData) => Promise<ReturnRequestState>;
}) {
  const t = useTranslations("returnRequest");
  const [state, action, pending] = useActionState(
    safeAction<ReturnRequestState>(request, () => ({ status: "error" }), keepTyped),
    { status: "idle" },
  );
  const noteId = useId();
  const errorId = useId();
  const one = items.length === 1;

  const message =
    state.status === "idle"
      ? null
      : state.status === "refused"
        ? t(state.reason)
        : state.status === "rate"
          ? t("rate", { minutes: String(state.minutes) })
          : t(state.status);

  return (
    <form
      action={action}
      className="flex flex-col gap-5"
      aria-describedby={message ? errorId : undefined}
    >
      <input type="hidden" name="locale" value={locale} />
      {message ? (
        <Alert id={errorId} variant={state.status === "refused" ? "warning" : "error"} live>
          {message}
        </Alert>
      ) : null}

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-3 text-body font-medium text-fg-primary">{t("items")}</legend>
        {items.map((i) => (
          <div
            key={i.id}
            data-testid="return-item"
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2"
          >
            <Checkbox
              name="item"
              value={i.id}
              defaultChecked={one}
              label={i.title}
              className="min-w-0"
            />
            {i.returnable_quantity > 1 ? (
              <Select
                name={`quantity:${i.id}`}
                label={t("quantity", { title: i.title })}
                hideLabel
                defaultValue="1"
                options={Array.from({ length: i.returnable_quantity }, (_, n) => ({
                  value: String(n + 1),
                  label: String(n + 1),
                }))}
                className="w-24"
              />
            ) : null}
          </div>
        ))}
      </fieldset>

      <Select
        name="reason_id"
        label={t("reason")}
        required
        defaultValue=""
        placeholder={t("reasonChoose")}
        options={reasons.map((r) => ({ value: r.id, label: r.label }))}
      />

      <div className="flex flex-col gap-1.5">
        <label htmlFor={noteId} className="text-body font-medium text-fg-primary">
          {t("note")}
        </label>
        <textarea
          id={noteId}
          name="note"
          rows={3}
          maxLength={NOTE_MAX}
          placeholder={t("notePlaceholder")}
          className="w-full rounded-input border border-line-strong bg-surface-card px-3.5 py-3 text-body text-fg-primary outline-none placeholder:text-fg-muted focus-visible:border-brand-primary focus-visible:shadow-focus"
        />
      </div>

      {policyCondition ? <p className="text-body text-fg-secondary">{policyCondition}</p> : null}
      {policyHref ? (
        <p className="text-body text-fg-secondary">
          {t.rich("policyNote", {
            link: (chunks) => (
              <a
                href={policyHref}
                className="rounded-xs font-semibold text-brand-primary-text underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
              >
                {chunks}
              </a>
            ),
          })}
        </p>
      ) : null}

      <div className="flex flex-col-reverse gap-3 md:flex-row md:justify-end">
        <ButtonLink href={backHref} variant="secondary">
          {t("back")}
        </ButtonLink>
        <Button type="submit" variant="primary" loading={pending}>
          {t("submit")}
        </Button>
      </div>
    </form>
  );
}
