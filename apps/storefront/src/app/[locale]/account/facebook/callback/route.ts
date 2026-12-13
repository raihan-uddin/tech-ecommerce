import { redirect } from "next/navigation";
import { finishSocial } from "../../../../../lib/social-sign-in.ts";

// "Continue with Facebook" (#920), step 2: Facebook sends the shopper back here with a one-time code.
// This exact address (https://<domain>/account/facebook/callback) is registered with Facebook
// (docs/runbooks/social-sign-in.md).

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  redirect(await finishSocial("facebook", new URL(request.url).searchParams));
}
