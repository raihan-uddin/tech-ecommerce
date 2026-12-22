import type { ReactNode } from "react";
import { ButtonLink, cx } from "@technova/ui";
import { IconCheck, IconHeadset, IconPhone, IconShield } from "@technova/ui/icons";
import type { ProductContent } from "../../lib/catalog/product-content.ts";
import type { SpecRow } from "../../lib/catalog/product-detail.ts";

// Product page content cards (T-03 198:3558, 198:3479, 198:3810, 198:3877; phones TM-03
// 198:11000, 198:11042; issue 904). Each card is called only with data that backs it
// (lib/catalog/product-content.ts); none has placeholder text. Product text stays English
// (`lang="en"`), labels come translated.

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/** At a glance (198:3479; phones 198:11000): the first specs, or the first key features. */
export function AtAGlance({
  title,
  glance,
  yes,
  no,
  className,
}: {
  title: string;
  glance: { specs: SpecRow[] } | { features: string[] };
  yes: string;
  no: string;
  className?: string;
}) {
  return (
    <section
      aria-label={title}
      className={cx(
        "flex flex-col gap-1.5 rounded-card-phone bg-brand-primary-soft p-3.5 md:gap-2 md:rounded-2xl md:p-6",
        className,
      )}
    >
      <h2 className="text-caption font-bold text-brand-primary-text md:text-body-sm md:font-bold">
        {title}
      </h2>
      {"specs" in glance ? (
        <dl lang="en" className="flex flex-wrap gap-x-5 gap-y-1 text-body md:text-body-lg">
          {glance.specs.map((row, i) => (
            <div key={i} className="flex gap-1.5">
              <dt className="text-fg-secondary">{row.label}:</dt>
              <dd className="font-medium text-fg-primary">{row.value ?? (row.bool ? yes : no)}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <ul lang="en" className="flex flex-col gap-1 text-body text-fg-primary md:text-body-lg">
          {glance.features.map((f, i) => (
            <li key={i}>{f}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** A titled list inside Our take. `mark` is the decorative sign before each line (+, −, •). */
function TakeList({
  title,
  items,
  mark,
  tone,
  lang,
}: {
  title: string;
  items: string[];
  mark: string;
  tone: "pros" | "cons" | "plain";
  /** "en" for product text; the warranty line is a translated label. */
  lang?: "en";
}) {
  const plain = tone === "plain";
  return (
    <div
      className={cx(
        "flex min-w-0 flex-1 flex-col gap-2 rounded-xl p-3.5 md:p-5",
        tone === "pros"
          ? "bg-status-success-soft"
          : tone === "cons"
            ? "bg-status-danger-soft"
            : "bg-surface-page",
      )}
    >
      <h3
        className={cx(
          "text-body font-bold md:text-body-lg md:font-bold",
          tone === "pros"
            ? "text-status-success-text"
            : tone === "cons"
              ? "text-status-danger-text"
              : "text-fg-primary",
        )}
      >
        {title}
      </h3>
      <ul
        lang={lang}
        className={cx(
          "flex flex-col gap-2",
          plain ? "text-body-sm text-fg-secondary" : "text-body-sm text-fg-primary md:text-body",
        )}
      >
        {items.map((item, i) => (
          <li key={i} className="flex gap-2">
            <span aria-hidden className="shrink-0">
              {mark}
            </span>
            <span className="min-w-0 wrap-break-word">{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface OurTakeLabels {
  title: string;
  pros: string;
  cons: string;
  bestFor: string;
  inBox: string;
  warranty: string;
  summaryBn: string;
  compareWith: string;
  /** "Reviewed by Name, 22 Dec 2026" already written in the page's language; null = no line. */
  reviewed: string | null;
}

/**
 * Our take (198:3558; phones 198:11042): the shop's notes on the product. Every block is left
 * out when its field is empty. `warranty` is the product's own months line, `compare` the linked
 * products that exist (already filtered by the caller).
 */
export function OurTake({
  content: c,
  warranty,
  compare,
  labels,
  className,
}: {
  content: ProductContent;
  warranty: string | null;
  compare: { href: string; label: string }[];
  labels: OurTakeLabels;
  className?: string;
}) {
  return (
    <section
      aria-labelledby="our-take"
      className={cx(
        "flex flex-col gap-2 rounded-card-phone border border-line-default bg-surface-card p-3.5 md:gap-4 md:rounded-2xl md:p-7",
        className,
      )}
    >
      <div className="flex flex-col gap-1 md:flex-row md:items-center md:justify-between">
        <h2 id="our-take" className="text-body-lg font-bold text-fg-primary md:text-h4">
          {labels.title}
        </h2>
        {labels.reviewed ? (
          <p className="flex items-center gap-1.5 text-caption font-semibold text-status-success-text">
            <IconCheck size={14} className="shrink-0" />
            {labels.reviewed}
          </p>
        ) : null}
      </div>
      {c.takeNote ? (
        <p
          lang={c.takeNoteLang}
          className="text-body-sm text-fg-secondary wrap-break-word md:text-body-lg"
        >
          {c.takeNote}
        </p>
      ) : null}
      {c.pros.length || c.cons.length ? (
        <div className="flex flex-col gap-3 md:flex-row md:gap-4">
          {c.pros.length ? (
            <TakeList title={labels.pros} items={c.pros} mark="+" tone="pros" lang="en" />
          ) : null}
          {c.cons.length ? (
            <TakeList title={labels.cons} items={c.cons} mark="−" tone="cons" lang="en" />
          ) : null}
        </div>
      ) : null}
      {c.bestFor.length || c.inBox.length || warranty ? (
        <div className="flex flex-col gap-3 md:flex-row md:gap-4">
          {c.bestFor.length ? (
            <TakeList title={labels.bestFor} items={c.bestFor} mark="•" tone="plain" lang="en" />
          ) : null}
          {c.inBox.length ? (
            <TakeList title={labels.inBox} items={c.inBox} mark="•" tone="plain" lang="en" />
          ) : null}
          {warranty ? (
            <TakeList title={labels.warranty} items={[warranty]} mark="•" tone="plain" />
          ) : null}
        </div>
      ) : null}
      {c.summaryBn ? (
        // Bangla in every locale: the heading and the text carry their own language.
        <div lang="bn" className="flex flex-col gap-1.5 rounded-xl bg-surface-page p-3.5 md:p-5">
          <h3 className="text-body font-bold text-fg-primary md:text-body-lg md:font-bold">
            {labels.summaryBn}
          </h3>
          <p className="text-body text-fg-secondary md:text-body-lg">{c.summaryBn}</p>
        </div>
      ) : null}
      {compare.length ? (
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-3">
          <h3 className="text-body font-semibold text-fg-primary">{labels.compareWith}</h3>
          <ul className="flex min-w-0 flex-wrap gap-x-2.5 gap-y-3">
            {compare.map((link) => (
              <li key={link.href} className="min-w-0">
                <a
                  href={link.href}
                  className={cx(
                    "tap-target flex max-w-full items-center gap-1 rounded-full border border-line-default bg-surface-card px-3 py-1.5 text-caption font-semibold text-brand-primary-text hover:border-line-strong",
                    focusRing,
                  )}
                >
                  <span className="truncate">{link.label}</span>
                  <span aria-hidden>→</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

/** Warranty card (198:3810): the product's own warranty months, and nothing else. */
export function WarrantyCard({ text }: { text: string }) {
  return (
    <p
      data-testid="warranty-card"
      className="flex items-center gap-2 rounded-card border border-line-default bg-surface-card p-4 text-body font-medium text-fg-primary"
    >
      <IconShield size={16} className="shrink-0 text-status-success-text" />
      {text}
    </p>
  );
}

/**
 * Need help choosing? (198:3877). "Chat Now" opens WhatsApp when business settings have a
 * number; without one the card calls the hotline instead. The caller renders it only when the
 * shop has one of the two (lib/catalog/product-content.ts `helpContact`).
 */
export function HelpCard({
  title,
  text,
  chat,
  call,
  showroom,
}: {
  title: string;
  text: ReactNode;
  /** WhatsApp link; `hint` is read after the label (where the link goes, new tab). */
  chat?: { href: string; label: string; hint: string };
  /** Used when there is no chat. */
  call?: { hotline: string; label: string };
  showroom?: { href: string; label: string };
}) {
  return (
    <section
      aria-labelledby="help-choosing"
      className="flex flex-col items-start gap-2.5 rounded-card bg-surface-dark p-4.5 focus-inverse"
    >
      <IconHeadset size={28} className="text-fg-muted" />
      <h2 id="help-choosing" className="text-h3 text-fg-inverse">
        {title}
      </h2>
      <p className="text-body text-fg-inverse-muted">{text}</p>
      {/* 44 px for real, not a widened hit area: the showroom link sits right below. */}
      {chat ? (
        <ButtonLink
          href={chat.href}
          target="_blank"
          rel="noopener noreferrer"
          variant="accent"
          className="min-h-11"
        >
          {chat.label}
          <span className="sr-only"> ({chat.hint})</span>
        </ButtonLink>
      ) : call ? (
        <ButtonLink
          href={`tel:${call.hotline.replace(/[^\d+]/g, "")}`}
          variant="accent"
          icon={<IconPhone size={18} />}
          className="min-h-11"
        >
          {call.label}
        </ButtonLink>
      ) : null}
      {showroom ? (
        <a
          href={showroom.href}
          className={cx(
            "flex min-h-11 items-center rounded-xs text-body font-semibold text-fg-inverse underline",
            focusRing,
          )}
        >
          {showroom.label}
        </a>
      ) : null}
    </section>
  );
}
