import { redirect } from "next/navigation";
import { safeNext } from "../../../../lib/auth.ts";
import { startGoogle } from "../../../../lib/google-sign-in.ts";

// "Continue with Google" (#920), step 1: send the shopper to Google (lib/google-sign-in.ts).
// `?next=` is where to land after signing in: a same-site path only. `?connect=1` is Profile's
// "Connect Google" for a signed-in customer.

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const next = safeNext(params.get("next"));
  redirect(await startGoogle(next, params.get("connect") === "1" ? "connect" : "sign-in"));
}
