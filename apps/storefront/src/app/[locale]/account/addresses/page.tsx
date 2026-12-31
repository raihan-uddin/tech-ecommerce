import { Badge, cx, EmptyState } from "@technova/ui";
import { IconMapPin, IconPlus } from "@technova/ui/icons";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { AccountShell, customerName } from "../../../../components/account/AccountShell.tsx";
import { AddressForm } from "../../../../components/account/AddressForm.tsx";
import { listAddresses, requireCustomer } from "../../../../lib/account.ts";
import { AddressDeleteButton } from "../../../../components/account/AddressDeleteButton.tsx";
import { FocusedStatus } from "../../../../components/account/FocusedStatus.tsx";
import { DropQueryParam } from "../../../../components/DropQueryParam.tsx";
import { FocusedAlert } from "../../../../components/FocusedAlert.tsx";
import { setDefaultAddress } from "../../../../lib/actions/account.ts";
import { addressText } from "../../../../lib/addresses.ts";
import { areaName } from "../../../../lib/area-names.ts";
import { href } from "../../../../lib/catalog/categories.ts";
import { withQuery } from "../../../../lib/auth.ts";
import { routes } from "../../../../lib/routes.ts";
import { ActionForm } from "../../../../components/ActionForm.tsx";

// Reads the request (cookies or query), so it is never cached; see lib/static-params.ts (issue 1098).
export const dynamic = "force-dynamic";

// Address book /account/addresses (#222; F-35 252:54902, no mobile frame: one column on phones):
// saved delivery addresses with label, default, edit, delete and set as default, and the add /
// edit form (the checkout's BD cascade). `?add=1` and `?edit=<id>` open the form, so the page
// works without JavaScript. The default address fills in the checkout.

type Props = PageProps<"/[locale]/account/addresses">;

const card = "rounded-card bg-surface-card p-5";
const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const action = cx(
  "min-h-11 min-w-11 justify-center rounded-xs text-body font-semibold hover:underline md:min-h-0 md:min-w-0",
  focus,
);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "account" });
  return { title: t("addresses"), robots: { index: false, follow: false } };
}

/** The form's heading: "Edit" and "Add address" go there, or the form opens far below the cards. */
const FORM_ID = "address-form";

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function AddressesPage({ params, searchParams }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const sp = await searchParams;
  const here = withQuery(routes.accountAddresses, sp);
  const customer = await requireCustomer(locale, here);
  const [t, addresses, messages] = await Promise.all([
    getTranslations({ locale, namespace: "account" }),
    listAddresses(locale, here),
    getMessages({ locale }),
  ]);
  const base = href(routes.accountAddresses, locale);
  const editing = addresses.find((a) => a.id === one(sp.edit));
  const adding = !editing && one(sp.add) !== undefined;
  const removed = one(sp.removed);
  const failed = one(sp.failed) !== undefined;

  return (
    <AccountShell locale={locale} customer={customer} active="addresses">
      <header className="flex flex-col gap-1">
        <h1 className="text-h1 text-fg-primary">{t("addresses")}</h1>
        <p className="text-body text-fg-secondary">{t("addressesIntro")}</p>
      </header>

      {failed ? (
        <>
          <FocusedAlert variant="error">{t("accountError.unavailable")}</FocusedAlert>
          <DropQueryParam name="failed" />
        </>
      ) : null}
      {removed ? (
        <FocusedStatus
          // A new line per deletion: the second one takes the focus too.
          key={addresses.length}
          className={cx("self-start rounded-xs text-body font-medium text-fg-primary", focus)}
        >
          {t(
            removed === "default" && addresses.length ? "addressDeletedDefault" : "addressDeleted",
          )}
        </FocusedStatus>
      ) : null}

      {addresses.length || adding ? null : (
        <EmptyState
          className="rounded-card border border-line-default bg-surface-card"
          icon={<IconMapPin size={24} />}
          title={t("noAddressesTitle")}
          description={t("noAddressesText")}
        />
      )}

      <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {addresses.map((a) => {
          const text = addressText(a, locale, areaName);
          return (
            <li
              key={a.id}
              data-testid="address-card"
              className={cx(
                card,
                "flex flex-col gap-2",
                a.isDefault ? "border-2 border-brand-primary" : "border border-line-default",
              )}
            >
              <p className="flex flex-wrap gap-2">
                <Badge>{t(`addressLabel.${a.label}`)}</Badge>
                {a.isDefault ? <Badge variant="new">{t("defaultBadge")}</Badge> : null}
              </p>
              <p className="text-body font-semibold text-fg-primary">
                {[a.name, a.phone].filter(Boolean).join(" · ")}
              </p>
              <p className="text-body text-fg-secondary">{text}</p>
              <div className="flex flex-wrap items-center gap-x-4">
                <a
                  href={`${base}?edit=${encodeURIComponent(a.id)}#${FORM_ID}`}
                  aria-label={t("editFor", { address: text })}
                  className={cx(action, "inline-flex items-center text-brand-primary-text")}
                >
                  {t("edit")}
                </a>
                <AddressDeleteButton
                  id={a.id}
                  locale={locale}
                  label={t("delete")}
                  ariaLabel={t("deleteFor", { address: text })}
                  confirmPrompt={t("addressDeleteConfirm")}
                  yesLabel={t("delete")}
                  noLabel={t("addressDeleteNo")}
                  className={cx(action, "text-status-danger-text")}
                />
                {a.isDefault ? null : (
                  <ActionForm action={setDefaultAddress}>
                    <input type="hidden" name="locale" value={locale} />
                    <input type="hidden" name="id" value={a.id} />
                    <button
                      type="submit"
                      aria-label={t("setDefaultFor", { address: text })}
                      className={cx(action, "text-fg-secondary")}
                    >
                      {t("setDefault")}
                    </button>
                  </ActionForm>
                )}
              </div>
            </li>
          );
        })}
        {adding || editing ? null : (
          <li>
            <a
              href={`${base}?add=1#${FORM_ID}`}
              data-testid="add-address"
              className={cx(
                "flex h-address-add w-full max-w-100 flex-col items-center justify-center gap-2 rounded-card border border-dashed border-line-strong p-5 text-body font-semibold text-brand-primary-text hover:bg-surface-card",
                focus,
              )}
            >
              <IconPlus size={24} />
              {t("addAddress")}
            </a>
          </li>
        )}
      </ul>

      {adding || editing ? (
        <section
          aria-labelledby={FORM_ID}
          className={cx(card, "flex flex-col gap-4 border border-line-default")}
        >
          <h2 id={FORM_ID} className="scroll-mt-24 text-h3 text-fg-primary">
            {editing ? t("editAddress") : t("addAddress")}
          </h2>
          <NextIntlClientProvider
            messages={{ account: messages.account, checkout: messages.checkout }}
          >
            <AddressForm
              // A fresh form per address: switching from one "Edit" to another resets the fields.
              key={editing?.id ?? "new"}
              locale={locale}
              {...(editing ? { address: editing } : {})}
              defaults={{
                name: customerName(customer),
                phone: customer.phone ?? "",
                isDefault: !addresses.length,
              }}
              cancelHref={base}
            />
          </NextIntlClientProvider>
        </section>
      ) : null}
    </AccountShell>
  );
}
