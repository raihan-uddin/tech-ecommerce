import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { INTEGRATIONS_MODULE } from "../../modules/integrations";
import type IntegrationsModuleService from "../../modules/integrations/service";
import { sendBrevoEmail, type BrevoConfig } from "../email/brevo";
import { storeInfo } from "../email/order-emails";
import { renderOwnerNotice, type OwnerNotice } from "../email/templates";

/**
 * Tells each of `owners` what a script on the server did with the staff account `account`
 * (scripts/grant-owner.ts, scripts/disable-staff.ts), and says so on the terminal. One email each,
 * so nobody sees another's address in the header. Never throws: the change is made already.
 */
export async function tellOwners(
  container: MedusaContainer,
  owners: string[],
  notice: OwnerNotice,
  account: string,
) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  for (const { to, problem } of await send(container, owners, notice, account)) {
    if (problem) logger.warn(`NOT told by email: ${to} (${problem}). Tell them yourself.`);
    else logger.info(`Told by email: ${to}`);
  }
}

/** `problem` says why an email did not go out. */
async function send(
  container: MedusaContainer,
  owners: string[],
  notice: OwnerNotice,
  account: string,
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
    const message = renderOwnerNotice({
      store: await storeInfo(container, "en"),
      notice,
      account,
    });
    const out = [];
    for (const to of owners) {
      const problem = await sendBrevoEmail(config, {
        to: [{ email: to }],
        ...message,
        tags: [`staff-${notice}`],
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
