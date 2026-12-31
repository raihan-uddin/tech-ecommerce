import "server-only";
import { AUTH_COOKIE, backendClientHeaders } from "./backend-headers.ts";
import { medusa } from "./medusa.ts";
import { cookies } from "next/headers";

/**
 * The signed-in customer's own email and whether it is confirmed (issue 1588), or null when
 * nobody is signed in or it cannot be read. `holder`: confirmed from inside the account, which
 * is what adds orders placed without signing in to it (issue 2112). Never throws: it only decides
 * whether a hint shows.
 */
export async function emailConfirmation(): Promise<{
  email: string | null;
  confirmed: boolean;
  holder: boolean;
} | null> {
  if (!(await cookies()).has(AUTH_COOKIE)) return null;
  try {
    return await medusa().client.fetch<{
      email: string | null;
      confirmed: boolean;
      holder: boolean;
    }>("/store/customers/me/email-confirmation", { headers: await backendClientHeaders() });
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status !== 401) console.warn("email confirmation unavailable", status);
    return null;
  }
}
