"use client";

import {
  Alert,
  Button,
  type ButtonProps,
  Input,
  Modal,
  PhoneInput,
  useKeptForm,
} from "@technova/ui";
import { IconCheck } from "@technova/ui/icons";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { sendLead, type LeadState } from "../../lib/actions/builder-lead.ts";
import { keepTyped, safeAction } from "../../lib/safe-action.ts";
import type { LeadKind } from "../../lib/builder/lead.ts";
import { dhakaLatest, dhakaToday, type FieldError } from "../../lib/demand.ts";
import { encodeState, type BuilderState } from "../../lib/builder/state.ts";
import { trackSiteSurveyRequest } from "../analytics/builder-events.ts";
import { track } from "../analytics/track.ts";
import { Turnstile } from "../Turnstile.tsx";

// "Book site survey" and "Talk to an engineer" (issue 610, spec §7.2): a button that opens the
// request form in a modal, with the package attached when there is one. The fields and checks
// are the Request this product form's (S-03, S-06): name, an 11-digit 01… mobile, the area, a
// preferred date (today or later) and a note. Sent: the request number. Needs the "builder"
// messages.

const IDLE: LeadState = { status: "idle" };

/** A click anywhere on the date field opens its picker where the browser can. */
function openPicker(e: { currentTarget: HTMLInputElement }) {
  try {
    e.currentTarget.showPicker?.();
  } catch {
    // Not allowed or not supported: the field still takes typing.
  }
}

function LeadForm({
  kind,
  pkg,
  firstField,
  onDone,
}: {
  kind: LeadKind;
  pkg: Pick<BuilderState, "answers" | "picks"> | null;
  firstField: RefObject<HTMLInputElement | null>;
  onDone: () => void;
}) {
  const t = useTranslations("builder");
  const locale = useLocale();
  const { state, dispatch, pending, onSubmit, onInput, errors } = useKeptForm(
    safeAction(sendLead, () => ({ status: "failed" }), keepTyped),
    IDLE,
  );
  const sent = state.status === "sent";
  const sentPanel = useRef<HTMLDivElement>(null);
  const errorText: Record<FieldError, string> = {
    required: t("leadErrorRequired"),
    email: t("leadErrorRequired"),
    phone: t("leadErrorPhone"),
    quantity: t("leadErrorRequired"),
    date: t("leadErrorDate"),
    dateFar: t("leadErrorDateFar"),
  };
  const err = (field: string) => {
    const e = errors[field];
    return e ? errorText[e] : undefined;
  };
  useEffect(() => {
    if (!sent) return;
    // The form (and its focused submit button) is gone: hand focus to Done.
    sentPanel.current?.querySelector("button")?.focus();
    // GA4 generate_lead (issue 552). Nothing the shopper typed is sent.
    track("generate_lead", { lead_source: kind === "site_survey" ? "site_survey" : "engineer" });
    if (kind === "site_survey") trackSiteSurveyRequest();
  }, [sent, kind]);

  return (
    <>
      {/* Always there, so the result is announced when it arrives. */}
      <div role="status">
        {sent ? (
          <div
            ref={sentPanel}
            className="flex flex-col items-center gap-2.5 py-4 text-center"
            data-testid="lead-sent"
          >
            <span className="inline-flex size-12 items-center justify-center rounded-full bg-status-success-soft text-status-success-text">
              <IconCheck size={24} />
            </span>
            <p className="text-h3 font-bold text-fg-primary">{t("leadSentTitle")}</p>
            {state.number ? (
              <p className="text-body text-fg-primary">
                {t("leadNumber")}{" "}
                <strong lang="en" data-testid="lead-number" className="tabular-nums">
                  {state.number}
                </strong>
              </p>
            ) : null}
            {state.phone ? (
              <p className="text-body text-fg-secondary">
                {t("leadSentCall", { phone: state.phone })}
              </p>
            ) : null}
            <Button variant="secondary" size="cta" onClick={onDone}>
              {t("leadDone")}
            </Button>
          </div>
        ) : null}
      </div>
      {sent ? null : (
        <form
          action={dispatch}
          onSubmit={onSubmit}
          onInput={onInput}
          noValidate
          className="flex flex-col gap-4"
          data-testid="lead-form"
        >
          <p className="text-body text-fg-secondary">
            {t(kind === "site_survey" ? "leadSurveyIntro" : "leadEngineerIntro")}
          </p>
          {pkg ? (
            <p className="rounded-xl bg-surface-page p-3 text-body text-fg-primary">
              {t("leadPackageAttached")}
            </p>
          ) : null}
          <input type="hidden" name="kind" value={kind} />
          <input type="hidden" name="locale" value={locale} />
          {pkg ? (
            <input
              type="hidden"
              name="p"
              value={encodeState({ answers: pkg.answers, picks: pkg.picks, step: 1 })}
            />
          ) : null}
          <input
            type="text"
            name="website"
            tabIndex={-1}
            autoComplete="off"
            aria-hidden
            className="sr-only"
          />
          <div className="grid gap-x-3 gap-y-4 md:grid-cols-2">
            <Input
              ref={firstField}
              compact
              name="name"
              autoComplete="name"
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
            <Input
              compact
              name="area"
              autoComplete="address-level2"
              required
              label={t("leadArea")}
              placeholder={t("leadAreaPlaceholder")}
              error={err("area")}
            />
            <Input
              compact
              name="preferred_date"
              type="date"
              min={dhakaToday()}
              max={dhakaLatest()}
              onClick={openPicker}
              label={t("leadDate")}
              error={err("preferred_date")}
            />
          </div>
          <Input compact name="note" label={t("leadNote")} placeholder={t("leadNotePlaceholder")} />
          {state.status === "failed" || state.status === "bot" || state.status === "limited" ? (
            <Alert variant="error" live>
              {t(
                state.status === "bot"
                  ? "leadBot"
                  : state.status === "limited"
                    ? "leadLimited"
                    : "leadFailed",
              )}
            </Alert>
          ) : null}
          <div>
            <Turnstile reset={state} />
            <Button type="submit" block size="cta" loading={pending}>
              {t("leadSubmit")}
            </Button>
          </div>
        </form>
      )}
    </>
  );
}

/**
 * The request button and its modal. `pkg` is the builder's answers and picks (null on the hub).
 * `buttonProps` style the button; `className` alone gives a plain text-link button.
 */
export function LeadRequest({
  kind,
  pkg = null,
  children,
  buttonProps,
  linkClassName,
  testId,
}: {
  kind: LeadKind;
  pkg?: Pick<BuilderState, "answers" | "picks"> | null;
  children: ReactNode;
  buttonProps?: Omit<ButtonProps, "children" | "onClick">;
  /** Draw a text link (the incomplete package's actions) instead of a button. */
  linkClassName?: string;
  testId?: string;
}) {
  const t = useTranslations("builder");
  const [open, setOpen] = useState(false);
  // A fresh form (and action state) every time the modal opens.
  const [key, setKey] = useState(0);
  const firstField = useRef<HTMLInputElement>(null);
  const show = () => {
    setKey((k) => k + 1);
    setOpen(true);
  };
  return (
    <>
      {linkClassName ? (
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={show}
          className={linkClassName}
          data-testid={testId}
        >
          {children}
        </button>
      ) : (
        <Button
          variant="secondary"
          {...buttonProps}
          aria-haspopup="dialog"
          onClick={show}
          data-testid={testId}
        >
          {children}
        </Button>
      )}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t(kind === "site_survey" ? "leadSurveyTitle" : "leadEngineerTitle")}
        closeLabel={t("close")}
        size="lg"
        initialFocus={firstField}
      >
        <LeadForm
          key={key}
          kind={kind}
          pkg={pkg}
          firstField={firstField}
          onDone={() => setOpen(false)}
        />
      </Modal>
    </>
  );
}
