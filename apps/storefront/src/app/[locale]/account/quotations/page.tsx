import { cx, EmptyState, formatDate } from "@technova/ui";
import { IconMail, IconPlus } from "@technova/ui/icons";
import type { Metadata } from "next";
import { NextIntlClientProvider, type Locale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { AccountShell } from "../../../../components/account/AccountShell.tsx";
import { FocusedStatus } from "../../../../components/account/FocusedStatus.tsx";
import {
  QuotationsTable,
  type PriceConfirm,
} from "../../../../components/account/QuotationsTable.tsx";
import { RequestProductButton } from "../../../../components/stock/Demand.tsx";
import { listQuotations, listRequests, requireCustomer } from "../../../../lib/account.ts";
import { withQuery } from "../../../../lib/auth.ts";
import { builderOn, securityOn } from "../../../../lib/builder/server.ts";
import { lockContactMessages } from "../../../../lib/builder/lock-contact.ts";
import { href } from "../../../../lib/catalog/categories.ts";
import { getStorefrontSettings } from "../../../../lib/data/settings.ts";
import { demandFlags } from "../../../../lib/demand.ts";
import { requestName, type OwnRequest } from "../../../../lib/own-demand.ts";
import { routes } from "../../../../lib/routes.ts";

// Reads the request (cookies or query), so it is never cached; see lib/static-params.ts (issue 1098).
export const dynamic = "force-dynamic";

// Quotations /account/quotations (issue 925; F-33 252:53897, no phone frame: rows stack): the
// quote and product requests the customer sent while signed in ("Get a quote", "Request this
// product"), with the status staff set on the Demand board. Requests have no number, amount, PDF
// or online acceptance, so Figma's Quote #, Amount, "Accept & Order", "Download PDF", "valid 7
// days" and the corporate-account banner are left out. "Request New Quote" opens the shop's
// request form, and only while the shop takes requests.
//
// Above them, the customer's quotations (issue 607): F-33's table with Accept & Order and
// Download PDF (components/account/QuotationsTable.tsx). Accept prices the package again at
// today's prices; the page says so before the button.

type Props = PageProps<"/[locale]/account/quotations">;

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const ERRORS = [
  "gone",
  "unavailable",
  "not_ready",
  "quotation_expired",
  "quotation_cancelled",
  "quotation_accepted",
  "quotation_outdated",
  "lines_unavailable",
  "out_of_stock",
] as const;
const money = (v: unknown) => {
  const n = Number(v);
  return typeof v === "string" && v !== "" && Number.isInteger(n) && n >= 0 ? n : null;
};

/** `?confirm=<id>&quoted=…&total=…&changes=…`: the backend's price_changed answer (display only). */
function priceConfirm(query: Record<string, string | string[] | undefined>): PriceConfirm | null {
  const id =
    typeof query.confirm === "string" && /^[\w-]{1,64}$/.test(query.confirm) ? query.confirm : null;
  const quoted = money(query.quoted);
  const total = money(query.total);
  if (!id || quoted === null || total === null) return null;
  return { id, quoted, total, changes: money(query.changes) ?? 0 };
}

/** F-33 status chips: Quoted (primary), Approved (success), Expired (neutral). */
const chip: Record<OwnRequest["status"], string> = {
  open: "bg-brand-primary-soft text-brand-primary-text",
  called: "bg-brand-primary text-brand-on-primary",
  fulfilled: "bg-status-success text-status-on-success",
  closed: "bg-line-strong text-fg-primary",
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "account" });
  return { title: t("quotationsTitle"), robots: { index: false, follow: false } };
}

export default async function QuotationsPage({ params, searchParams }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const query = await searchParams;
  const here = withQuery(routes.accountQuotations, query);
  const customer = await requireCustomer(locale, here);
  // Quotations are always listed (staff quotes do not need the builder); while the builder is
  // off, a builder quotation keeps its PDF but not Accept (lead decision, PR 1514 review).
  const [t, requests, storefront, messages, builder, security, quotes] = await Promise.all([
    getTranslations({ locale, namespace: "account" }),
    listRequests(locale, here),
    getStorefrontSettings(),
    getMessages({ locale }),
    builderOn(),
    securityOn(),
    listQuotations(locale, here),
  ]);
  const quoteList = quotes.status === "ok" ? quotes.data : [];
  const showQuotes = quotes.status === "unavailable" || quoteList.length > 0;
  const error = ERRORS.find((e) => e === query.error) ?? null;
  // Only a number from the customer's own list: never text taken from the link.
  const ready =
    query.done === "quoted" && quoteList.some((q) => q.number === query.number)
      ? (query.number as string)
      : null;
  const flags = demandFlags(storefront?.demand);
  const newQuote = flags.request ? (
    <NextIntlClientProvider messages={{ stock: messages.stock, turnstile: messages.turnstile }}>
      <RequestProductButton alsoNotify={false} buttonProps={{ variant: "primary" }}>
        <IconPlus size={16} />
        {t("quoteNew")}
      </RequestProductButton>
    </NextIntlClientProvider>
  ) : null;

  return (
    <AccountShell locale={locale} customer={customer} active="quotations">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-h1 text-fg-primary">{t("quotationsTitle")}</h1>
          <p className="text-body text-fg-secondary">{t("quotationsIntro")}</p>
        </div>
        {newQuote}
      </header>

      {error || ready ? (
        <FocusedStatus
          className={cx(
            "self-start rounded-xs text-body font-medium",
            error ? "text-status-danger-text" : "text-fg-primary",
            focus,
          )}
        >
          {error ? t(`accountError.${error}`) : t("quoteReady", { number: ready! })}
        </FocusedStatus>
      ) : null}

      {showQuotes ? (
        <section aria-labelledby="quotations-list" className="flex flex-col gap-3">
          <h2 id="quotations-list" className="text-h3 font-semibold text-fg-primary">
            {t("quotationsList")}
          </h2>
          {quotes.status === "unavailable" ? (
            <p
              role="alert"
              data-testid="quotations-unavailable"
              className="text-body text-status-danger-text"
            >
              {t("loadFailed")}
            </p>
          ) : (
            <>
              <p className="text-body-sm text-fg-secondary">{t("quoteAcceptNote")}</p>
              <NextIntlClientProvider
                messages={{
                  account: messages.account,
                  builder: lockContactMessages(messages.builder),
                }}
              >
                <QuotationsTable
                  locale={locale}
                  quotations={quoteList}
                  confirm={priceConfirm(query)}
                  contact={typeof query.contact === "string" ? query.contact : null}
                  builders={{ cctv: builder, security }}
                />
              </NextIntlClientProvider>
            </>
          )}
        </section>
      ) : null}

      {showQuotes ? (
        <h2 className="text-h3 font-semibold text-fg-primary">{t("requestsList")}</h2>
      ) : null}

      {requests.length ? (
        <div className="overflow-hidden rounded-card border border-line-default bg-surface-card">
          {/* Explicit roles: the phone layout changes `display`, which drops table semantics in WebKit. */}
          <table role="table" className="w-full text-left text-body text-fg-primary max-md:block">
            <thead
              role="rowgroup"
              className="bg-surface-page text-caption font-semibold text-fg-secondary max-md:sr-only"
            >
              <tr role="row">
                <th role="columnheader" scope="col" className="w-44 py-3 pr-3 pl-5 font-semibold">
                  {t("quoteDate")}
                </th>
                <th role="columnheader" scope="col" className="px-3 py-3 font-semibold">
                  {t("quoteItems")}
                </th>
                <th role="columnheader" scope="col" className="w-21 px-3 py-3 font-semibold">
                  {t("quoteQty")}
                </th>
                <th role="columnheader" scope="col" className="w-45 py-3 pr-5 pl-3 font-semibold">
                  {t("quoteStatus")}
                </th>
              </tr>
            </thead>
            <tbody
              role="rowgroup"
              className="max-md:flex max-md:flex-col max-md:divide-y max-md:divide-line-default"
            >
              {requests.map((r) => {
                const name = requestName(r) ?? t("alertGone");
                return (
                  <tr
                    role="row"
                    key={r.id}
                    data-testid="quote-row"
                    className="max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-3 max-md:gap-y-1 max-md:p-4"
                  >
                    <td
                      role="cell"
                      className="py-3.5 pr-3 pl-5 font-semibold whitespace-nowrap tabular-nums max-md:order-2 max-md:p-0 max-md:text-caption max-md:font-normal max-md:text-fg-secondary"
                    >
                      {formatDate(r.created_at, locale)}
                    </td>
                    <td
                      role="cell"
                      className="px-3 py-3.5 max-md:order-1 max-md:w-full max-md:p-0 max-md:font-semibold"
                    >
                      {r.product ? (
                        <a
                          href={href(`/${r.product.handle}`, locale)}
                          className={cx("rounded-xs hover:underline", focus)}
                        >
                          {name}
                        </a>
                      ) : (
                        name
                      )}
                    </td>
                    <td
                      role="cell"
                      className="px-3 py-3.5 tabular-nums max-md:order-3 max-md:p-0 max-md:text-caption max-md:text-fg-secondary"
                    >
                      <span className="md:hidden">
                        {t("quoteQtyValue", { n: String(r.quantity) })}
                      </span>
                      <span className="max-md:hidden">{r.quantity}</span>
                    </td>
                    <td
                      role="cell"
                      className="py-3.5 pr-5 pl-3 max-md:order-4 max-md:ml-auto max-md:p-0"
                    >
                      <span
                        className={cx(
                          "inline-flex rounded-badge px-2 py-0.75 text-caption font-semibold",
                          chip[r.status],
                        )}
                      >
                        {t(`quoteStatusName.${r.status}`)}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState
          className="rounded-card border border-line-default bg-surface-card"
          icon={<IconMail size={24} />}
          title={t("noQuotesTitle")}
          description={t("noQuotesText")}
        />
      )}
    </AccountShell>
  );
}
