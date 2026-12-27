import { LoginForm } from "../../components/login-form.tsx";
import { signInError } from "../../lib/messages.ts";

export const metadata = { title: "Sign in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  const params = await searchParams;
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-4 py-10">
      <div className="rounded-tile border border-line-default bg-surface-card p-6 shadow-card">
        <h1 className="text-h2 text-fg-primary">Sign in</h1>
        <p className="mt-2 text-body-sm text-fg-muted">Staff account for this shop.</p>
        <LoginForm initialError={signInError(params.error)} nextPath={params.next ?? null} />
      </div>
    </main>
  );
}
