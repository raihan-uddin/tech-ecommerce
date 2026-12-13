import { redirect } from "next/navigation";
import { finishSocial } from "../../../../../lib/social-sign-in.ts";

// "Continue with Google" (#920), step 2: Google sends the shopper back here with a one-time code.
// This exact address (https://<domain>/account/google/callback) is registered with Google
// (docs/runbooks/social-sign-in.md).

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  redirect(await finishSocial("google", new URL(request.url).searchParams));
}
