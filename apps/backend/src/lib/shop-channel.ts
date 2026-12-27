import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { JOB_ALERT } from "./job-alerts";

const ALERT_EVERY_MS = 60 * 60_000;
let alertedAt = 0;

/**
 * The sales channel the shop sells through (issue 1775): the one of the storefront's publishable
 * key (`MEDUSA_PUBLISHABLE_KEY`, the same value the storefront has), because Medusa gives every
 * cart that key's channel. The store's default channel is only a setting: staff can change it, and
 * then the shop would count stock that no cart can take.
 *
 * The default is still the answer without the variable (a developer's machine, tests), and when
 * the key cannot say: unknown, revoked, or with no or several channels. Medusa refuses every cart
 * of such a key, so that is reported (log-alerts.sh emails the owner). A failed read throws.
 */
export async function shopChannelId(container: MedusaContainer): Promise<string | null> {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const token = process.env.MEDUSA_PUBLISHABLE_KEY;
  if (token) {
    const { data } = await query.graph({
      entity: "api_key",
      fields: ["revoked_at", "sales_channels_link.sales_channel_id"],
      filters: { token, type: "publishable" },
    });
    const key = data[0] as unknown as
      | {
          revoked_at?: string | Date | null;
          sales_channels_link?: ({ sales_channel_id: string } | null)[] | null;
        }
      | undefined;
    const channels = (key?.sales_channels_link ?? []).flatMap((l) =>
      l ? [l.sales_channel_id] : [],
    );
    // As Medusa: a key with an end date works until then.
    const revoked = !!key?.revoked_at && new Date(key.revoked_at) <= new Date();
    if (key && !revoked && channels.length === 1) {
      alertedAt = 0;
      return channels[0]!;
    }
    if (Date.now() - alertedAt >= ALERT_EVERY_MS) {
      alertedAt = Date.now();
      const why = !key
        ? "is not known"
        : revoked
          ? "is revoked"
          : `has ${channels.length} sales channels, not one`;
      container
        .resolve(ContainerRegistrationKeys.LOGGER)
        .error(
          `${JOB_ALERT} stock: the storefront's publishable key ${why}: customers cannot start a ` +
            "cart. Check it in admin: Settings, Publishable API Keys.",
        );
    }
  }
  const { data: stores } = await query.graph({
    entity: "store",
    fields: ["default_sales_channel_id"],
  });
  return (
    (stores[0] as { default_sales_channel_id?: string | null } | undefined)
      ?.default_sales_channel_id ?? null
  );
}
