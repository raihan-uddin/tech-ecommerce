import { Button } from "@technova/ui";
import { IconLogout } from "@technova/ui/icons";
import type { Metadata } from "next";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { redirect } from "next/navigation";
import { AuthShell } from "../../../components/auth/AuthShell.tsx";
import { currentCustomer } from "../../../lib/account.ts";
import { signOut } from "../../../lib/actions/auth.ts";
import { href } from "../../../lib/catalog/categories.ts";
import { routes } from "../../../lib/routes.ts";

// My account /account (#736): the signed-in customer's name and number, and sign out. Order
// history and tracking (#220-#224, #238) come next. Without a valid session: the login page,
// which sends the shopper back here.

type Props = PageProps<"/[locale]/account">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: locale as Locale, namespace: "auth" });
  return { title: t("accountTitle"), robots: { index: false, follow: false } };
}

export default async function AccountPage({ params }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale);
  const here = href(routes.account, locale);
  const customer = await currentCustomer();
  if (!customer) redirect(`${href(routes.login, locale)}?next=${encodeURIComponent(here)}`);
  const t = await getTranslations({ locale, namespace: "auth" });
  const name = [customer.first_name, customer.last_name].filter(Boolean).join(" ");
  const rows: [string, string][] = [
    [t("name"), name],
    [t("phone"), customer.phone ?? ""],
    [t("email"), customer.email ?? ""],
  ];
  return (
    <AuthShell
      locale={locale}
      crumb={t("accountTitle")}
      heading={t("accountHello", { name: customer.first_name || name })}
      intro={t("accountIntro")}
      aside={null}
    >
      <dl className="flex flex-col divide-y divide-line-default rounded-card border border-line-default">
        {rows
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k} className="flex flex-wrap justify-between gap-2 px-4 py-3">
              <dt className="text-body text-fg-secondary">{k}</dt>
              <dd className="text-body font-semibold text-fg-primary">{v}</dd>
            </div>
          ))}
      </dl>
      <form action={signOut}>
        <input type="hidden" name="next" value={href(routes.home, locale)} />
        <Button type="submit" variant="secondary" icon={<IconLogout size={16} />}>
          {t("signOut")}
        </Button>
      </form>
    </AuthShell>
  );
}
