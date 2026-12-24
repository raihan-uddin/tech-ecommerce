import type { MedusaContainer } from "@medusajs/framework/types";
import { INTEGRATIONS_MODULE } from "../../modules/integrations";
import type IntegrationsModuleService from "../../modules/integrations/service";
import { sendBrevoEmail, type BrevoConfig } from "../email/brevo";
import { storeInfo } from "../email/order-emails";
import { renderOwnerAdded } from "../email/templates";

/**
 * Tells each of the other Owners that `added` became an Owner (scripts/grant-owner.ts). One email
 * each, so nobody sees another's address in the header. Never throws: `problem` says why an email
 * did not go out.
 */
export async function sendOwnerAddedEmails(
  container: MedusaContainer,
  owners: string[],
  added: string,
): Promise<{ to: string; problem: string | null }[]> {
  const all = (problem: string) => owners.map((to) => ({ to, problem }));
  if (!owners.length) return [];
  try {
    const connector = await container
      .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
      .getConfig("email");
    if (!connector) return all("the email connector is not set up");
    const config = connector.values as unknown as BrevoConfig;
    if (config.mode !== "live") return all("the email connector is in test mode");
    const message = renderOwnerAdded({ store: await storeInfo(container, "en"), added });
    const out = [];
    for (const to of owners) {
      const problem = await sendBrevoEmail(config, {
        to: [{ email: to }],
        ...message,
        tags: ["staff-owner-added"],
      }).then(
        () => null,
        (err: Error) => err.message,
      );
      out.push({ to, problem });
    }
    return out;
  } catch (err) {
    return all((err as Error).message);
  }
}
