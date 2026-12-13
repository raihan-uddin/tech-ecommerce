import { redirect } from "next/navigation";
import { safeNext } from "../../../../lib/auth.ts";
import { startSocial } from "../../../../lib/social-sign-in.ts";

// "Continue with Google" (#920), step 1: send the shopper to Google (lib/social-sign-in.ts).
// `?next=` is where to land after signing in: a same-site path only.

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const next = safeNext(new URL(request.url).searchParams.get("next"));
  redirect(await startSocial("google", next));
}
