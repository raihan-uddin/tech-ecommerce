import { Alert, cx, formatDate, formatNumber, formatPrice, Price } from "@technova/ui";
import type { SecurityEvaluateRequest } from "@technova/clients/builder-security";
import type { Metadata } from "next";
import { NextIntlClientProvider, type Locale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { AddPackage } from "../../../../components/builder/AddPackage.tsx";
import { localeUrl } from "../../../../i18n/alternates.ts";
import { asksDoor, editHref } from "../../../../lib/builder/account-view.ts";
import { builderContact } from "../../../../lib/builder/page.ts";
import { anyBuilderOn, sharedPackage } from "../../../../lib/builder/server.ts";
import { whatsappShareHref } from "../../../../lib/builder/share.ts";
import { allGood as isAllGood, SHARE_CODE, sharedPath } from "../../../../lib/builder/shared.ts";
import { encodeSecurity } from "../../../../lib/builder/security-state.ts";
import { byMetre, encodeState } from "../../../../lib/builder/state.ts";
import { href } from "../../../../lib/catalog/categories.ts";
import { siteUrl } from "../../../../lib/site.ts";

// A read-only shared package /b/{code} (issue 600; Figma P-11 244:14114): the package with
// today's prices, the date it was shared, a banner when a price moved since, and each part that
// went out of stock with the engine's swap. Add all to cart, Open & change in builder, the PDF
// quote and Ask on WhatsApp. Rendered per request (prices and stock are today's), so no ISR entry
// is made for any code; a code of the wrong shape is a 404 before any backend call. noindex, and
// robots.txt disallows /b/. 404 while the package builder is off. Nothing about who shared it.

type Props = PageProps<"/[locale]/b/[code]">;

export const dynamic = "force-dynamic";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const action = cx(
  "inline-flex min-h-11 items-center justify-center rounded-button border border-line-strong bg-surface-card px-4 text-body font-semibold text-fg-primary hover:bg-surface-page",
  focus,
);

/** The shared package for this request, or a 404 (wrong shape, unknown code, builder off). */
async function load(code: string) {
  if (!SHARE_CODE.test(code) || !(await anyBuilderOn())) notFound();
  return (await sharedPackage(code)) ?? notFound();
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = (await params).locale as Locale;
  const t = await getTranslations({ locale, namespace: "sharedPackage" });
  return { title: t("eyebrow"), robots: { index: false, follow: false } };
}

export default async function SharedPackagePage({ params }: Props) {
  const { locale: raw, code } = await params;
  const locale = raw as Locale;
  setRequestLocale(locale);
  const share = await load(code);
  const [t, tBuilder, messages, contact] = await Promise.all([
    getTranslations({ locale, namespace: "sharedPackage" }),
    getTranslations({ locale, namespace: "builder" }),
    getMessages({ locale }),
    builderContact(locale),
  ]);
  // null: it cannot be priced now. What was shared is shown, without any amount.
  const { current } = share;
  const ok = current?.status === "ok";
  // "Add all" and the PDF for a door package are in the builder, which asks about it first.
  const ready = ok && !asksDoor(share);
  const cctv = share.builder === "security" ? null : share.request;
  const state = cctv && { answers: cctv.answers, picks: cctv.picks ?? {} };
  const attendance = share.builder === "security" ? share.request : null;
  const title = share.label?.[locale] ?? t(cctv ? "eyebrow" : "eyebrowSecurity");
  const lines = (current ?? share.shared).lines;
  const quantity = (role: string, n: number) =>
    byMetre(role) ? tBuilder("metres", { n: formatNumber(n) }) : `× ${formatNumber(n)}`;
  const install = current?.installation;
  const installRow = !install
    ? null
    : (install.mode === "band" || install.mode === "per_door") && install.amount !== null
      ? { label: t("installationBand"), amount: install.amount }
      : install.mode === "phone"
        ? { label: tBuilder("installationPhone"), amount: null }
        : install.mode === "survey"
          ? { label: tBuilder("installationSurvey"), amount: null }
          : null;
  const changes = share.price_changes
    .map((c) => `${c.title} ${formatPrice(c.from)} → ${formatPrice(c.to)}`)
    .join("; ");
  const allGood = isAllGood(share);
  const wa = contact.whatsapp
    ? whatsappShareHref(
        contact.whatsapp,
        [
          t(cctv ? "whatsappText" : "whatsappTextSecurity"),
          title,
          ...(current ? [`${tBuilder("total")}: ${formatPrice(current.total)}`] : []),
        ],
        localeUrl(sharedPath(share.code), locale, siteUrl()),
      )
    : null;
  const quoteState = state
    ? encodeState({ ...state, step: 7 })
    : attendance &&
      encodeSecurity({ answers: attendance.answers, picks: attendance.picks ?? {}, step: 1 });
  const builderMessages = messages.builder as Record<string, string>;

  return (
    <main id="main" className="mx-auto flex max-w-page flex-col gap-5 px-gutter py-5 md:gap-6">
      <header className="flex flex-wrap items-start justify-between gap-4 rounded-card border border-line-default bg-surface-card p-6 max-md:rounded-card-phone max-md:p-4">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-caption font-semibold text-brand-primary-text">
            {t(cctv ? "eyebrow" : "eyebrowSecurity")}
          </p>
          <h1 className="text-h1 text-fg-primary">{title}</h1>
          <p className="text-body-sm text-fg-secondary" data-testid="shared-on">
            {t("sharedOn", { date: formatDate(share.shared_at, locale) })}
          </p>
        </div>
        {current && current.total > 0 ? <Price amount={current.total} size="lg" /> : null}
      </header>

      {share.price_changes.length ? (
        <Alert variant="info" data-testid="share-price-banner">
          {t("priceChanged", {
            count: share.price_changes.length,
            n: formatNumber(share.price_changes.length),
            changes,
          })}
          {allGood ? ` ${t("allGood")}` : null}
        </Alert>
      ) : allGood ? (
        <p className="text-body text-fg-secondary" data-testid="share-all-good">
          {t("allGood")}
        </p>
      ) : null}

      {share.stock_flags.map((f) => (
        <Alert key={f.variant_id} variant="warning" data-testid="share-stock-flag">
          <span className="font-semibold">{t("outOfStock", { title: f.title })}</span>{" "}
          {f.swap
            ? t("swapTo", { title: f.swap.title, price: formatPrice(f.swap.price) })
            : t("noSwap")}
          {f.swap?.reason ? (
            <span className="block text-caption text-fg-secondary">{f.swap.reason[locale]}</span>
          ) : null}
        </Alert>
      ))}

      {ok ? null : (
        <Alert variant="warning" data-testid="share-needs-change">
          {t(current ? "needsChange" : "noPrice")}
          {(current?.checks ?? [])
            .filter((c) => c.level === "block")
            .map((c, i) => (
              <span key={i} className="block text-caption">
                {c.message[locale] || c.message.en}
              </span>
            ))}
        </Alert>
      )}

      <section aria-label={t("lines")}>
        <ul className="divide-y divide-line-default overflow-hidden rounded-card border border-line-default bg-surface-card max-md:rounded-card-phone">
          {lines.map((l) => (
            <li
              key={`${l.role}-${l.variant_id}-${l.mount ?? ""}`}
              data-testid="share-line"
              className="flex items-center gap-4 px-5 py-3 max-md:px-4"
            >
              <span className="min-w-0 flex-1 text-body text-fg-primary">{l.title}</span>
              <span className="shrink-0 text-body-sm text-fg-secondary tabular-nums">
                {quantity(l.role, l.quantity)}
              </span>
              <span className="w-24 shrink-0 text-right text-body font-semibold text-fg-primary tabular-nums">
                {current ? formatPrice(l.total) : "—"}
              </span>
            </li>
          ))}
          {current?.requested?.map((r) => (
            <li
              key={`requested-${r.variant_id}`}
              data-testid="share-requested"
              className="flex items-center gap-4 px-5 py-3 max-md:px-4"
            >
              <span className="flex min-w-0 flex-1 flex-col text-body text-fg-primary">
                {r.title}
                <span className="text-caption text-fg-secondary">{t("requested")}</span>
              </span>
              <span className="shrink-0 text-body-sm text-fg-secondary tabular-nums">
                {quantity("lock", r.quantity)}
              </span>
              <span className="w-24 shrink-0 text-right text-body font-semibold text-fg-primary">
                —
              </span>
            </li>
          ))}
          {installRow ? (
            <li className="flex items-center gap-4 px-5 py-3 max-md:px-4">
              <span className="min-w-0 flex-1 text-body text-fg-primary">{installRow.label}</span>
              {installRow.amount !== null ? (
                <>
                  <span className="shrink-0 text-body-sm text-fg-secondary tabular-nums">
                    {quantity("installation", 1)}
                  </span>
                  <span className="w-24 shrink-0 text-right text-body font-semibold text-fg-primary tabular-nums">
                    {formatPrice(installRow.amount)}
                  </span>
                </>
              ) : null}
            </li>
          ) : null}
        </ul>
      </section>

      <div className="flex flex-wrap gap-3 max-md:flex-col max-md:items-stretch">
        {ready ? (
          <NextIntlClientProvider
            messages={{
              builder: {
                addPackage: builderMessages.addPackage!,
                addPartial: builderMessages.addPartial!,
                addError: builderMessages.addError!,
              },
            }}
          >
            <div className="flex flex-col gap-1">
              <AddPackage
                source={
                  state
                    ? { kind: "full", state }
                    : { kind: "security", request: attendance as SecurityEvaluateRequest }
                }
                label={t("addAll")}
                block={false}
                className="max-md:w-full"
              />
            </div>
          </NextIntlClientProvider>
        ) : null}
        <a href={href(editHref(share), locale)} className={action}>
          {t("openInBuilder")}
        </a>
        {ready && quoteState ? (
          <a
            href={`/api/builder/quote?locale=${locale}&p=${quoteState}`}
            download
            className={action}
          >
            {tBuilder("quotePdf")}
          </a>
        ) : null}
        {wa ? (
          <a href={wa} target="_blank" rel="noopener" className={action}>
            {t("askWhatsapp")}
          </a>
        ) : null}
      </div>
    </main>
  );
}
