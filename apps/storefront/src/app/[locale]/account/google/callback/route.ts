import { redirect } from "next/navigation";
import { finishGoogle } from "../../../../../lib/google-sign-in.ts";
import { withReadLimit } from "../../../../../lib/read-limit.ts";

// "Continue with Google" (#920), step 2: Google sends the shopper back here with a one-time code.
// This exact address (https://<domain>/account/google/callback) is registered in the Google
// OAuth client (docs/runbooks/google-sign-in.md).

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  redirect(await withReadLimit(null, () => finishGoogle(searchParams)));
}
