"use client";

import {
  Alert,
  Button,
  type ButtonProps,
  Checkbox,
  formatNumber,
  Input,
  Modal,
  PhoneInput,
  useKeptForm,
  useOptionalToast,
} from "@technova/ui";
import { IconBell, IconCheck, IconPackage } from "@technova/ui/icons";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  alertAccount,
  notifyMe,
  requestProduct,
  type AlertOwn,
  type DemandState,
} from "../../lib/actions/demand.ts";
import { SIGNED_IN_COOKIE } from "../../lib/signed-in.ts";
import { keepTyped, safeAction } from "../../lib/safe-action.ts";
import { dhakaLatest, dhakaToday, type FieldError } from "../../lib/demand.ts";
import { StickyBuyBar, type StickyProduct } from "../product/StickyBuyBar.tsx";
import { AlertOwnNote, alertWaits } from "./AlertOwnNote.tsx";
import { Turnstile } from "../Turnstile.tsx";
import { track } from "../analytics/track.ts";

// Stock-state UI (S-02 235:9557, S-03 235:10552, S-05 236:10231, S-06 243:13627): Notify me and
// Request this product. Strings come from the "stock" messages (passed by StockMessages).

const IDLE: DemandState = { status: "idle" };

function useErrorText() {
  const t = useTranslations("stock");
  const text: Record<FieldError, string> = {
    required: t("errorRequired"),
    email: t("errorEmail"),
    phone: t("errorPhone"),
    quantity: t("errorQuantity"),
    date: t("errorDate"),
    dateFar: t("errorDateFar"),
  };
  return (errors: Partial<Record<string, FieldError>>, field: string) => {
    const e = errors[field];
    return e ? text[e] : undefined;
  };
}

/** A click anywhere on a date field opens its picker where the browser can (typing still works). */
function openPicker(e: { currentTarget: HTMLInputElement }) {
  try {
    e.currentTarget.showPicker?.();
  } catch {
    // Not allowed here (e.g. a cross-origin frame) or not supported: the field still takes typing.
  }
}

/** The send failed, or the bot check did (#34). */
function Failed({ state }: { state: DemandState }) {
  const t = useTranslations("stock");
  const tBot = useTranslations("turnstile");
  if (state.status !== "failed" && state.status !== "bot") return null;
  return (
    <Alert variant="error" live>
      {state.status === "bot" ? tBot("failed") : t("failed")}
    </Alert>
  );
}

/**
 * Hidden fields of both forms: the page locale (language of the staff/shopper emails) and a
 * honeypot that people (and assistive tech) never see; bots that fill every field are dropped.
 */
function HiddenFields() {
  const locale = useLocale();
  return (
    <>
      <input type="hidden" name="locale" value={locale} />
      <input
        type="text"
        name="website"
        tabIndex={-1}
        autoComplete="off"
        aria-hidden
        className="sr-only"
      />
    </>
  );
}

/**
 * Where a signed-in customer's alert goes, asked once the form is in the browser (the page is
 * cached and the same for everyone). Undefined for a guest, and until the answer is there.
 */
function useAlertAccount(): AlertOwn | undefined {
  const [own, setOwn] = useState<AlertOwn>();
  useEffect(() => {
    if (!document.cookie.split("; ").includes(`${SIGNED_IN_COOKIE}=1`)) return;
    let live = true;
    alertAccount().then(
      (answer) => live && answer && setOwn(answer),
      () => {}, // Not known: the form is the guest's, and the answer after sending still says it.
    );
    return () => {
      live = false;
    };
  }, []);
  return own;
}

/**
 * Notify me (S-06 #2, P-27 #901): email required, mobile optional. Email only at launch. A
 * signed-in customer sees the account's address in the field from the start, because that is
 * where the alert goes whatever is typed (issues 1718, 2141).
 */
export function NotifyForm({ variantId }: { variantId: string }) {
  const t = useTranslations("stock");
  const toast = useOptionalToast();
  const err = useErrorText();
  const own = useAlertAccount();
  const to = typeof own === "object" ? own.to : undefined;
  const { state, dispatch, pending, onSubmit, onInput, errors } = useKeptForm(
    safeAction(notifyMe, () => ({ status: "failed" }), keepTyped),
    IDLE,
  );
  const toasted = useRef(false);
  useEffect(() => {
    if (state.status === "sent" && !toasted.current) {
      toasted.current = true;
      // GA4 generate_lead (issue 552). Nothing the shopper typed is sent.
      track("generate_lead", { lead_source: "notify_me" });
      if (!state.own) toast?.({ variant: "success", tone: "dark", message: t("notifySent") });
    }
  }, [state.status, state.own, toast, t]);
  if (state.status === "sent" && state.own) {
    return (
      <Alert variant={alertWaits(state.own) ? "warning" : "success"} live>
        {t("notifySent")} <AlertOwnNote own={state.own} />
      </Alert>
    );
  }
  if (state.status === "sent") {
    // The toast (P-27) announces it; the inline note stays for sighted users but is not a second
    // live region, so screen readers hear it once (review of #962).
    return (
      <Alert variant="success" live={!toast}>
        {t("notifySent")}
      </Alert>
    );
  }
  return (
    <form
      action={dispatch}
      onSubmit={onSubmit}
      onInput={onInput}
      noValidate
      className="flex flex-col gap-3"
      aria-label={t("notifyTitle")}
    >
      <p className="text-body font-semibold text-fg-primary">{t("notifyTitle")}</p>
      <input type="hidden" name="variant_id" value={variantId} />
      <HiddenFields />
      <Input
        // Mounted again with the account's address once it is known.
        key={to ?? ""}
        name="email"
        type="email"
        autoComplete="email"
        required
        defaultValue={to}
        readOnly={!!to}
        label={t("email")}
        error={err(errors, "email")}
      />
      <PhoneInput
        name="phone"
        label={t("phoneOptional")}
        invalidMessage={t("errorPhone")}
        error={err(errors, "phone")}
      />
      <Failed state={state} />
      <div>
        <Turnstile reset={state} />
        <Button type="submit" block loading={pending}>
          {t("notifySubmit")}
        </Button>
      </div>
      <p className="text-caption text-fg-muted">
        {own ? <AlertOwnNote own={own} /> : t("notifyHelp")}
      </p>
    </form>
  );
}

export interface RequestProductProps {
  /** The out-of-stock variant; omitted on search with no results (free-text product). */
  variantId?: string;
  /** Product title and "Out of stock · last price ৳…" line shown on top of the form. */
  product?: { title: string; lastPrice?: string; image?: ReactNode };
  /** Pre-filled free text (the search query). */
  productText?: string;
  /** Offer "also notify me"; false when the shop turned Notify me off. */
  alsoNotify?: boolean;
}

/**
 * Request this product form (S-03 235:10553), with the validation (S-06 #4) and sent (S-06 #3)
 * states. `firstField` is the field the dialog focuses when it opens.
 */
function RequestForm({
  variantId,
  product,
  productText,
  alsoNotify = true,
  firstField,
  onDone,
}: RequestProductProps & { firstField: RefObject<HTMLInputElement | null>; onDone: () => void }) {
  const t = useTranslations("stock");
  const err = useErrorText();
  const { state, dispatch, pending, onSubmit, onInput, errors } = useKeptForm(
    safeAction(requestProduct, () => ({ status: "failed" }), keepTyped),
    IDLE,
  );
  const sent = state.status === "sent";
  // The form (and its focused submit button) is removed when sent: hand focus to Keep shopping.
  const sentPanel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (sent) sentPanel.current?.querySelector("button")?.focus();
    // GA4 generate_lead (issue 552). Nothing the shopper typed is sent.
    if (sent) track("generate_lead", { lead_source: "product_request" });
  }, [sent]);
  return (
    <>
      {/* Always there, so the result is announced when it arrives. */}
      <div role="status">
        {sent ? (
          <div ref={sentPanel} className="flex flex-col items-center gap-2.5 py-4 text-center">
            <span className="inline-flex size-12 items-center justify-center rounded-full bg-status-success-soft text-status-success-text">
              <IconCheck size={24} />
            </span>
            <p className="text-h3 leading-6.25 font-bold text-fg-primary">{t("requestSent")}</p>
            <p className="text-body text-fg-secondary">
              {state.phone ? t("requestSentCall", { phone: state.phone }) : t("requestSentText")}
            </p>
            {state.own ? (
              <p className="text-body text-fg-secondary">
                <AlertOwnNote own={state.own} />
              </p>
            ) : null}
            <Button variant="secondary" size="cta" onClick={onDone}>
              {t("keepShopping")}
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
        >
          <HiddenFields />
          {product ? (
            <div className="flex items-center gap-3 rounded-xl bg-surface-page p-3">
              {product.image ? (
                <span className="size-13 shrink-0 overflow-hidden rounded-lg border border-line-default bg-surface-card">
                  {product.image}
                </span>
              ) : null}
              <span className="flex min-w-0 flex-col gap-0.5">
                <span lang="en" className="truncate text-body font-semibold text-fg-primary">
                  {product.title}
                </span>
                {product.lastPrice ? (
                  <span className="text-caption font-medium text-status-danger-text">
                    <span aria-hidden="true">● </span>
                    {product.lastPrice}
                  </span>
                ) : null}
              </span>
            </div>
          ) : null}
          {variantId ? (
            <input type="hidden" name="variant_id" value={variantId} />
          ) : (
            <Input
              ref={firstField}
              compact
              name="product_text"
              required
              defaultValue={productText}
              label={t("productName")}
              error={err(errors, "product_text")}
            />
          )}
          {/* Two columns, 12 apart; rows 16 apart (235:10570). One column on phones. */}
          <div className="grid gap-x-3 gap-y-4 md:grid-cols-2">
            <Input
              {...(variantId ? { ref: firstField } : {})}
              compact
              name="quantity"
              type="number"
              inputMode="numeric"
              min={1}
              defaultValue={1}
              required
              label={t("quantity")}
              error={err(errors, "quantity")}
            />
            <Input
              compact
              name="needed_by"
              type="date"
              min={dhakaToday()}
              max={dhakaLatest()}
              onClick={openPicker}
              label={t("neededBy")}
              error={err(errors, "needed_by")}
            />
            <Input
              compact
              name="name"
              autoComplete="name"
              required
              label={t("name")}
              error={err(errors, "name")}
            />
            <PhoneInput
              compact
              name="phone"
              required
              label={t("phone")}
              invalidMessage={t("errorPhone")}
              error={err(errors, "phone")}
            />
            <Input
              compact
              name="email"
              type="email"
              autoComplete="email"
              label={t("email")}
              placeholder={t("optional")}
              error={err(errors, "email")}
            />
            <Input
              compact
              name="company"
              autoComplete="organization"
              label={t("company")}
              placeholder={t("companyPlaceholder")}
            />
          </div>
          <Input compact name="note" label={t("note")} placeholder={t("notePlaceholder")} />
          {variantId && alsoNotify ? (
            <Checkbox name="also_notify" value="1" label={t("alsoNotify")} />
          ) : null}
          <Failed state={state} />
          <div>
            <Turnstile reset={state} />
            <Button type="submit" block size="cta" loading={pending}>
              {t("requestSubmit")}
            </Button>
          </div>
          <p className="text-caption text-fg-muted">{t("requestHelp")}</p>
        </form>
      )}
    </>
  );
}

/** The Request this product modal and the function that opens it. */
function useRequestModal(props: RequestProductProps) {
  const t = useTranslations("stock");
  const [open, setOpen] = useState(false);
  // A fresh form (and action state) every time the modal opens.
  const [key, setKey] = useState(0);
  const firstField = useRef<HTMLInputElement>(null);
  const close = () => setOpen(false);
  return {
    show: () => {
      setKey((k) => k + 1);
      setOpen(true);
    },
    modal: (
      <Modal
        open={open}
        onClose={close}
        title={t("requestTitle")}
        closeLabel={t("close")}
        size="lg"
        initialFocus={firstField}
      >
        <RequestForm key={key} {...props} firstField={firstField} onDone={close} />
      </Modal>
    ),
  };
}

/** A button that opens the Request this product modal. */
export function RequestProductButton({
  children,
  buttonProps,
  ...props
}: RequestProductProps & { children: ReactNode; buttonProps?: Omit<ButtonProps, "children"> }) {
  const { show, modal } = useRequestModal(props);
  return (
    <>
      <Button variant="secondary" {...buttonProps} aria-haspopup="dialog" onClick={show}>
        {children}
      </Button>
      {modal}
    </>
  );
}

/**
 * The same modal behind a plain button the caller styles: the bulk "Get a quote" price box
 * (T-03 198:3414).
 */
export function RequestProductBox({
  children,
  className,
  ...props
}: RequestProductProps & { children: ReactNode; className?: string }) {
  const { show, modal } = useRequestModal(props);
  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={show} className={className}>
        {children}
      </button>
      {modal}
    </>
  );
}

/**
 * Out-of-stock buy box (S-02 235:10507): Notify me (inline form) and Request this product
 * (modal), then the similar-in-stock list (`children`). Phones get both actions in a sticky bar
 * (S-05); tablets get the stock state and price with both actions in a bar that is always there
 * (S-07 252:16522). `notify` and `request` are the shop's demand switches (admin settings): an
 * action that is off is not shown.
 */
export function OutOfStockPanel({
  variantId,
  product,
  notify = true,
  request = true,
  sticky,
  status,
  price,
  priceUnit,
  waiting = null,
  expected,
  children,
}: {
  variantId: string;
  product: RequestProductProps["product"];
  notify?: boolean;
  /**
   * "N people are waiting for this" (issue 817): the shop's public count, or null when it does not
   * show one (switched off, or fewer people than its minimum). Shown with Notify me only.
   */
  waiting?: number | null;
  /**
   * "Expected around {date}" (issue 319), an `ExpectedDate`: only while a restock is expected and
   * its date has not passed.
   */
  expected?: ReactNode;
  request?: boolean;
  /** Photo and name for the desktop sticky bar. */
  sticky: StickyProduct;
  /** "Out of stock" and the formatted price, for the tablet and desktop bars. */
  status: string;
  price?: string;
  /** "per metre" unit label for cable products, omitted otherwise. */
  priceUnit?: ReactNode;
  children?: ReactNode;
}) {
  const t = useTranslations("stock");
  const [notifyOpen, setNotifyOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const formRegion = useRef<HTMLDivElement>(null);
  const regionId = useId();
  const outText =
    notify && request
      ? t("outText")
      : notify
        ? t("outTextNotify")
        : request
          ? t("outTextRequest")
          : null;
  /** Set when the form is opened, until it is in view with its first field focused. */
  const focusForm = useRef(false);
  const showNotify = () => {
    focusForm.current = true;
    setNotifyOpen(true);
  };
  // Once the open form is committed (its fields exist), bring it into view and focus the first
  // one. Not in a frame callback: on arrival with `#notify` the form is opened during hydration,
  // and the frame could run before React commits it, so the field was not there to focus.
  useEffect(() => {
    if (!notifyOpen || !focusForm.current) return;
    focusForm.current = false;
    formRegion.current?.scrollIntoView({ block: "center" });
    formRegion.current?.querySelector<HTMLInputElement>('input[name="email"]')?.focus();
  }, [notifyOpen]);
  // A product card's Notify me link (issue 1015) lands here with `#notify`: open the form. Not
  // before the page has loaded: the browser applies the `#notify` fragment when parsing ends,
  // and as the target is not focusable Chromium then clears the focus, so a field focused during
  // an early hydration lost it again (the e2e "Notify me … by keyboard" flake).
  useEffect(() => {
    if (!notify || window.location.hash !== "#notify") return;
    if (document.readyState === "complete") {
      showNotify();
      return;
    }
    window.addEventListener("load", showNotify, { once: true });
    return () => window.removeEventListener("load", showNotify);
    // Once, on arrival.
  }, []);
  return (
    <>
      <div
        ref={panel}
        id="notify"
        // Tablets (S-07 252:16473): in the right column, where the buy buttons would be; the
        // title alone, padding 16.
        className="flex flex-col gap-3.5 rounded-card-phone border border-line-strong bg-surface-card p-5 md:max-lg:col-start-2 md:max-lg:row-start-5 md:max-lg:gap-2.5 md:max-lg:p-4 md:max-lg:in-data-variants:row-start-6"
      >
        <div className="flex items-center gap-3">
          <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-primary-soft text-brand-primary-text md:max-lg:hidden">
            <IconBell size={22} />
          </span>
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className="text-h3 leading-6.25 font-bold text-fg-primary md:max-lg:text-body-lg md:max-lg:leading-5.5">
              {t("outTitle")}
            </p>
            {outText ? (
              <p className="text-body text-fg-secondary md:max-lg:hidden">{outText}</p>
            ) : null}
            {expected ? (
              <p className="text-body font-semibold text-fg-primary">{expected}</p>
            ) : null}
            {notify && waiting ? (
              <p data-testid="waiting-count" className="text-body font-semibold text-fg-primary">
                {t("waiting", { count: waiting, n: formatNumber(waiting) })}
              </p>
            ) : null}
          </div>
        </div>
        {notifyOpen || !notify ? null : (
          <Button
            block
            size="cta"
            icon={<IconBell size={18} className="size-4.25 md:max-lg:hidden" />}
            aria-expanded={false}
            aria-controls={regionId}
            onClick={showNotify}
          >
            <span className="whitespace-normal">{t("notifyMe")}</span>
          </Button>
        )}
        <div id={regionId} ref={formRegion} hidden={!notifyOpen}>
          {notifyOpen ? <NotifyForm variantId={variantId} /> : null}
        </div>
        {request ? (
          <RequestProductButton
            variantId={variantId}
            product={product}
            alsoNotify={notify}
            buttonProps={{ block: true, size: "cta" }}
          >
            {/* Long label: wrap on phones instead of widening the page. Tablets: the short one. */}
            <span className="whitespace-normal md:max-lg:hidden">{t("requestCta")}</span>
            <span className="hidden md:max-lg:inline">{t("requestTitle")}</span>
          </RequestProductButton>
        ) : null}
      </div>
      {children}

      {notify || request ? (
        // Desktop: stock state, price and out-of-stock actions in the sticky bar (issue 906,
        // issue 176). Tablets have the always-on bar below (S-07).
        <StickyBuyBar anchor={panel} product={sticky} desktopOnly>
          <div className="flex shrink-0 flex-col items-end">
            <span className="text-caption font-semibold text-status-danger-text">{status}</span>
            {price ? (
              <span className="flex items-baseline gap-1.5">
                <span className="text-price text-brand-accent-text tabular-nums">{price}</span>
                {priceUnit}
              </span>
            ) : null}
          </div>
          {request ? (
            <RequestProductButton
              variantId={variantId}
              product={product}
              alsoNotify={notify}
              buttonProps={{ className: "tap-target shrink-0" }}
            >
              {t("requestShort")}
            </RequestProductButton>
          ) : null}
          {notify ? (
            <Button
              className="tap-target shrink-0"
              icon={<IconBell size={18} />}
              onClick={showNotify}
            >
              {t("notifyShort")}
            </Button>
          ) : null}
        </StickyBuyBar>
      ) : null}

      {notify || request ? (
        <div
          data-sticky-cta
          className="fixed inset-x-0 bottom-0 z-30 flex gap-2 border-t border-line-default bg-surface-card px-gutter pt-3 pb-[max(--spacing(3),env(safe-area-inset-bottom))] md:hidden"
        >
          {notify ? (
            <Button
              size="lg"
              className="min-w-0 flex-1"
              icon={<IconBell size={18} />}
              onClick={showNotify}
            >
              {t("notifyShort")}
            </Button>
          ) : null}
          {request ? (
            <RequestProductButton
              variantId={variantId}
              product={product}
              alsoNotify={notify}
              buttonProps={{ variant: "accent", size: "lg", className: "min-w-0 flex-1" }}
            >
              {t("requestShort")}
            </RequestProductButton>
          ) : null}
        </div>
      ) : null}

      {notify || request ? (
        // Tablets (S-07 252:16522): stock state and price, then Request and Notify me.
        // `data-sticky-oos`: the cookie banner sits above this bar (Consent.tsx).
        <div
          data-sticky-oos
          className="fixed inset-x-0 bottom-0 z-30 hidden items-center gap-3 border-t border-line-default bg-surface-card px-gutter pt-3 pb-[max(--spacing(6),env(safe-area-inset-bottom))] md:max-lg:flex"
        >
          <p className="flex min-w-0 flex-1 flex-col">
            <span className="text-caption font-semibold text-status-danger-text">{status}</span>
            {price ? (
              <span className="text-price font-extrabold text-fg-primary tabular-nums">
                {price}
              </span>
            ) : null}
          </p>
          {request ? (
            <RequestProductButton
              variantId={variantId}
              product={product}
              alsoNotify={notify}
              buttonProps={{ size: "cta" }}
            >
              {t("requestShort")}
            </RequestProductButton>
          ) : null}
          {notify ? (
            <Button size="cta" onClick={showNotify}>
              {t("notifyShort")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/** "Nothing similar in stock" (S-06 #7). `request` off: the notice without the request offer. */
export function NothingSimilar({
  variantId,
  product,
  alsoNotify,
  request = true,
}: Pick<RequestProductProps, "variantId" | "product" | "alsoNotify"> & { request?: boolean }) {
  const t = useTranslations("stock");
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-line-default bg-surface-card p-5 text-center md:max-lg:col-span-2">
      <IconPackage size={24} className="text-fg-muted" />
      <p className="text-body font-semibold text-fg-primary">{t("nothingSimilar")}</p>
      {request ? (
        <>
          <p className="text-body text-fg-secondary">{t("nothingSimilarText")}</p>
          <RequestProductButton variantId={variantId} product={product} alsoNotify={alsoNotify}>
            {t("requestTitle")}
          </RequestProductButton>
        </>
      ) : null}
    </div>
  );
}
