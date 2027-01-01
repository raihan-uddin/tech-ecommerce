import { LoginForm } from "../../components/login-form.tsx";
import { ShopLogo } from "../../components/shop-logo.tsx";
import { loadLoginBrand } from "../../lib/login-brand.ts";
import { medusaOrigin } from "../../lib/medusa-auth.ts";
import { LOGIN, signInError } from "../../lib/messages.ts";
import { loadAdminTheme } from "../../lib/theme.ts";

export const metadata = { title: "Sign in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  const params = await searchParams;
  // Issue 2369: the shop's logo or name; without an answer the page simply goes without.
  const origin = medusaOrigin(process.env.MEDUSA_BACKEND_URL);
  const brand = origin
    ? await loadLoginBrand(fetch, origin, loadAdminTheme().appearance === "dark")
    : null;
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-4 py-10">
      <div className="flex flex-col rounded-tile border border-line-default bg-surface-card p-6 shadow-card">
        {brand ? (
          <div className="mb-6">
            <ShopLogo brand={brand} />
          </div>
        ) : null}
        <h1 className="text-h2 text-fg-primary">{LOGIN.title}</h1>
        <p className="mt-2 text-body-sm text-fg-muted">{LOGIN.help}</p>
        <LoginForm initialError={signInError(params.error)} nextPath={params.next ?? null} />
      </div>
    </main>
  );
}
