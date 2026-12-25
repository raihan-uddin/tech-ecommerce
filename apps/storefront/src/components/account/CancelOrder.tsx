"use client";

import { Alert, Button, Modal } from "@technova/ui";
import { useTranslations } from "next-intl";
import { usePathname, useRouter } from "next/navigation";
import { useId, useRef, useState, useTransition } from "react";
import type { CancelResult } from "../../lib/order-cancel.ts";
import { keepTyped, settle } from "../../lib/safe-action.ts";

// Customer self-cancel (issue 1554): "Cancel order", a confirmation dialog with an optional
// reason, then the answer. Shown only while the backend says the order can be cancelled
// (`can_cancel`); the backend checks again, so a refusal (packed meanwhile, paid online) is shown
// as a message. Needs the "cancelOrder" messages in a NextIntlClientProvider.
// Words follow docs/l10n/glossary.md; the order number keeps Latin digits.

const REASON_MAX = 500;

/** The message key of each refusal. */
const MESSAGE = {
  canceled: "canceled",
  packed: "packed",
  paid_online: "paidOnline",
  change_open: "changeOpen",
} as const;

export function CancelOrder({
  number,
  cancel,
  onCancelled,
}: {
  number: number;
  /** A server action: cancels the order with the reason (or null). */
  cancel: (reason: string | null) => Promise<CancelResult>;
  /**
   * After a successful cancel, e.g. the guest lookup marks its result cancelled. Default: the
   * page reloads its data with `?cancelled=1`, so it shows Cancelled and says it worked.
   */
  onCancelled?: () => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const t = useTranslations("cancelOrder");
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<CancelResult | null>(null);
  const [pending, start] = useTransition();
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const reasonId = useId();

  const submit = () => {
    const reason = reasonRef.current?.value.trim() || null;
    start(async () => {
      const r = await settle<CancelResult>(
        () => cancel(reason),
        () => ({ status: "error" }),
        keepTyped,
      );
      setResult(r);
      setOpen(false);
      if (r.status !== "cancelled") return;
      if (onCancelled) onCancelled();
      else router.replace(`${pathname}?cancelled=1`, { scroll: false });
    });
  };

  const message =
    !result || result.status === "cancelled"
      ? null
      : result.status === "refused"
        ? t(MESSAGE[result.reason])
        : result.status === "rate"
          ? t("rate", { minutes: String(result.minutes) })
          : t(result.status);

  return (
    <div className="flex flex-col gap-3" data-testid="cancel-order">
      {result?.status === "cancelled" ? (
        <Alert variant="success" live>
          {t("done")}
        </Alert>
      ) : (
        <>
          {message ? (
            <Alert variant={result?.status === "refused" ? "warning" : "error"} live>
              {message}
            </Alert>
          ) : null}
          {result?.status === "refused" ? null : (
            <div>
              <Button variant="secondary" onClick={() => setOpen(true)}>
                {t("button")}
              </Button>
            </div>
          )}
        </>
      )}
      <Modal
        open={open}
        onClose={() => (pending ? undefined : setOpen(false))}
        title={t("title", { number: String(number) })}
        closeLabel={t("close")}
        initialFocus={reasonRef}
        footer={
          <div className="flex flex-col-reverse gap-3 md:flex-row md:justify-end">
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={pending}>
              {t("keep")}
            </Button>
            <Button
              variant="primary"
              onClick={submit}
              loading={pending}
              data-testid="cancel-order-confirm"
            >
              {t("confirm")}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-4">
          <p>{t("text")}</p>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={reasonId} className="text-body font-medium text-fg-primary">
              {t("reasonLabel")}
            </label>
            <textarea
              ref={reasonRef}
              id={reasonId}
              name="reason"
              rows={3}
              maxLength={REASON_MAX}
              placeholder={t("reasonPlaceholder")}
              className="w-full rounded-input border border-line-strong bg-surface-card px-3.5 py-3 text-body text-fg-primary outline-none placeholder:text-fg-muted focus-visible:border-brand-primary focus-visible:shadow-focus"
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}
