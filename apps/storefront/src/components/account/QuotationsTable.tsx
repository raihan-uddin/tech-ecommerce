import { ButtonLink, cx, formatDate, formatPrice } from "@technova/ui";
import type { Locale } from "next-intl";
import { Fragment } from "react";
import { getTranslations } from "next-intl/server";
import { acceptQuotation } from "../../lib/actions/builder-account.ts";
import { AcceptWithContact } from "./AcceptWithContact.tsx";
import { PendingSubmit } from "./PendingSubmit.tsx";
import {
  pieceCount,
  requestedSummary,
  type Quotation,
  type QuotationStatus,
} from "../../lib/builder/account-view.ts";
import { ActionForm } from "../ActionForm.tsx";

// F-33 (252:53897) quotations table (issue 925): number, items, pieces, amount, status, and
// Accept & Order (quoted only, within its 7 days; a builder quotation only while the builder is
// on) and Download PDF. A lock that is out of stock is named as
// requested, outside the amount, and Accept asks who to call about it (issue 609). Accept prices the package
// again at today's prices; when anything changed, `confirm` holds the backend's two totals and
// the row asks before accepting at today's total. Phones: each row stacks.

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/** F-33 chips: Quoted (primary), Accepted (success), Expired and Cancelled (neutral). */
const chip: Record<QuotationStatus, string> = {
  quoted: "bg-brand-primary text-brand-on-primary",
  accepted: "bg-status-success text-status-on-success",
  expired: "bg-line-strong text-fg-primary",
  cancelled: "bg-line-strong text-fg-primary",
};

export interface PriceConfirm {
  id: string;
  quoted: number;
  total: number;
  changes: number;
}

export async function QuotationsTable({
  locale,
  quotations,
  confirm,
  contact,
  builders,
}: {
  locale: Locale;
  quotations: readonly Quotation[];
  confirm: PriceConfirm | null;
  /** The quotation whose lock went out of stock since: Accept asks who to call about it. */
  contact: string | null;
  /** While its builder is off the backend refuses Accept on a builder quotation (404). */
  builders: Record<"cctv" | "security", boolean>;
}) {
  const t = await getTranslations({ locale, namespace: "account" });
  const cell = "px-3 py-3.5 max-md:p-0";
  return (
    <div className="overflow-hidden rounded-card border border-line-default bg-surface-card">
      {/* Explicit roles: the phone layout changes `display`, which drops table semantics in WebKit. */}
      <table role="table" className="w-full text-left text-body text-fg-primary max-md:block">
        <thead
          role="rowgroup"
          className="bg-surface-page text-caption font-semibold text-fg-secondary max-md:sr-only"
        >
          <tr role="row">
            <th role="columnheader" scope="col" className="w-32 py-3 pr-3 pl-5 font-semibold">
              {t("quoteNumber")}
            </th>
            <th role="columnheader" scope="col" className="px-3 py-3 font-semibold">
              {t("quoteItems")}
            </th>
            <th role="columnheader" scope="col" className="w-16 px-3 py-3 font-semibold">
              {t("quoteQty")}
            </th>
            <th role="columnheader" scope="col" className="w-30 px-3 py-3 font-semibold">
              {t("quoteAmount")}
            </th>
            <th role="columnheader" scope="col" className="w-36 px-3 py-3 font-semibold">
              {t("quoteStatus")}
            </th>
            <th role="columnheader" scope="col" className="w-40 py-3 pr-5 pl-3">
              <span className="sr-only">{t("quotePdf")}</span>
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup" className="divide-y divide-line-default max-md:flex max-md:flex-col">
          {quotations.map((q) => {
            // Staff quotations can always be accepted; builder ones only while the builder is on.
            const acceptable =
              q.status === "quoted" && (q.source === "staff" || builders[q.builder ?? "cctv"]);
            const who = acceptable && (!!q.requested?.length || contact === q.id);
            const asking = acceptable && !who && confirm?.id === q.id ? confirm : null;
            const date =
              q.status === "quoted"
                ? t("quoteAcceptBy", { date: formatDate(q.expires_at, locale) })
                : q.status === "accepted" && q.accepted_at
                  ? t("quoteAcceptedOn", { date: formatDate(q.accepted_at, locale) })
                  : q.status === "expired"
                    ? t("quoteExpiredOn", { date: formatDate(q.expires_at, locale) })
                    : null;
            return (
              <Fragment key={q.id}>
                <tr
                  role="row"
                  data-testid="quotation-row"
                  data-status={q.status}
                  className="align-top max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-3 max-md:gap-y-1.5 max-md:p-4"
                >
                  <td
                    role="cell"
                    className="py-3.5 pr-3 pl-5 font-semibold whitespace-nowrap tabular-nums max-md:order-1 max-md:p-0"
                  >
                    {q.number}
                  </td>
                  <td role="cell" className={cx(cell, "max-md:order-3 max-md:w-full")}>
                    {q.title}
                    {q.requested?.length ? (
                      <span
                        data-testid="quotation-requested"
                        className="block text-caption text-fg-secondary"
                      >
                        {t("requestedItems", { items: requestedSummary(q.requested) })}
                      </span>
                    ) : null}
                  </td>
                  <td
                    role="cell"
                    className={cx(
                      cell,
                      "tabular-nums max-md:order-4 max-md:text-caption max-md:text-fg-secondary",
                    )}
                  >
                    <span className="md:hidden">
                      {t("quoteQtyValue", { n: String(pieceCount(q.lines)) })}
                    </span>
                    <span className="max-md:hidden">{pieceCount(q.lines)}</span>
                  </td>
                  <td
                    role="cell"
                    className={cx(
                      cell,
                      "font-semibold whitespace-nowrap tabular-nums max-md:order-5 max-md:ml-auto",
                    )}
                  >
                    {formatPrice(q.total)}
                  </td>
                  <td role="cell" className={cx(cell, "max-md:order-2 max-md:ml-auto")}>
                    <span className="flex flex-col items-start gap-1 max-md:items-end">
                      <span
                        data-testid="quotation-status"
                        className={cx(
                          "inline-flex rounded-badge px-2 py-0.75 text-caption font-semibold",
                          chip[q.status],
                        )}
                      >
                        {t(`quoteState.${q.status}`)}
                      </span>
                      {date ? <span className="text-caption text-fg-secondary">{date}</span> : null}
                    </span>
                  </td>
                  <td
                    role="cell"
                    className="py-3.5 pr-5 pl-3 max-md:order-6 max-md:w-full max-md:p-0"
                  >
                    <span className="flex flex-col items-stretch gap-2">
                      {acceptable && !asking && !who ? (
                        <ActionForm action={acceptQuotation} className="flex">
                          <input type="hidden" name="locale" value={locale} />
                          <input type="hidden" name="id" value={q.id} />
                          <PendingSubmit
                            className="w-full"
                            aria-label={t("quoteAcceptFor", { number: q.number })}
                          >
                            {t("quoteAccept")}
                          </PendingSubmit>
                        </ActionForm>
                      ) : null}
                      {q.has_pdf ? (
                        <ButtonLink
                          href={`/api/account/quotations/${encodeURIComponent(q.id)}/pdf`}
                          variant="ghost"
                          download
                          aria-label={t("quotePdfFor", { number: q.number })}
                        >
                          {t("quotePdf")}
                        </ButtonLink>
                      ) : null}
                    </span>
                  </td>
                </tr>
                {who ? (
                  <tr role="row" className="max-md:flex max-md:px-4 max-md:pb-4">
                    <td role="cell" className="px-5 pb-4 max-md:w-full max-md:p-0" colSpan={6}>
                      <AcceptWithContact id={q.id} number={q.number} />
                    </td>
                  </tr>
                ) : null}
                {asking ? (
                  <tr role="row" className="max-md:flex max-md:px-4 max-md:pb-4">
                    <td role="cell" className="px-5 pb-4 max-md:w-full max-md:p-0" colSpan={6}>
                      <div
                        role="alert"
                        data-testid="price-confirm"
                        className="flex flex-col gap-3 rounded-lg border border-status-warning bg-status-warning-soft p-4"
                      >
                        <p className="text-body font-semibold text-fg-primary">
                          {t("quoteConfirmTitle", { number: q.number })}
                        </p>
                        <p className="text-body text-fg-primary tabular-nums">
                          {t("quoteConfirmText", {
                            quoted: formatPrice(asking.quoted),
                            total: formatPrice(asking.total),
                            count: asking.changes,
                            n: String(asking.changes),
                          })}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <ActionForm action={acceptQuotation}>
                            <input type="hidden" name="locale" value={locale} />
                            <input type="hidden" name="id" value={q.id} />
                            <input type="hidden" name="accept_total" value={asking.total} />
                            <PendingSubmit>
                              {t("quoteConfirmYes", { total: formatPrice(asking.total) })}
                            </PendingSubmit>
                          </ActionForm>
                          <a
                            href="?"
                            className={cx(
                              "inline-flex min-h-11 items-center rounded-button border border-line-strong bg-surface-card px-4 text-body font-semibold text-fg-primary hover:bg-surface-page md:min-h-10",
                              focus,
                            )}
                          >
                            {t("quoteConfirmNo")}
                          </a>
                        </div>
                      </div>
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
