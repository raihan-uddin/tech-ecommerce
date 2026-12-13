import { redirect } from "next/navigation";
import { safeNext } from "../../../../lib/auth.ts";
import { startSocial } from "../../../../lib/social-sign-in.ts";

// "Continue with Facebook" (#920), step 1: send the shopper to Facebook (lib/social-sign-in.ts).
// `?next=` is where to land after signing in: a same-site path only. `?connect=1` is Profile's
// "Connect Facebook" for a signed-in customer.

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const next = safeNext(params.get("next"));
  redirect(
    await startSocial("facebook", next, params.get("connect") === "1" ? "connect" : "sign-in"),
  );
}
