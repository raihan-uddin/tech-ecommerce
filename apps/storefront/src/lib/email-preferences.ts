import "server-only";
import { backendClientHeaders } from "./backend-headers.ts";
import { medusa } from "./medusa.ts";

/** What the backend's `/store/customers/me/email-preferences` answers (issues 1738, 1718). */
export type EmailPreferences =
  { confirmed: false } | { confirmed: true; topics: { reviews: boolean; alerts: boolean } };

/** Which of these emails the signed-in customer's own address gets; null when it can't be read. */
export async function emailPreferences(): Promise<EmailPreferences | null> {
  try {
    return await medusa().client.fetch<EmailPreferences>("/store/customers/me/email-preferences", {
      headers: await backendClientHeaders(),
    });
  } catch (err) {
    console.warn("email preferences unavailable", (err as { status?: number }).status);
    return null;
  }
}
