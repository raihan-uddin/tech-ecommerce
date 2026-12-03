import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules, NotificationStatus } from "@medusajs/framework/utils";

/** Failed emails are retried every 10 minutes, at most this many times, for one day. */
export const MAX_EMAIL_ATTEMPTS = 6;
const WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Retries failed emails (#487), for example while Brevo is down or before the email connector is
 * configured. Re-creating a notification with the same idempotency key re-sends only a failed
 * one (Medusa never re-sends a successful key). The attempt count lives in `data._attempts`.
 */
export async function retryFailedEmails(container: MedusaContainer) {
  const notifications = container.resolve(Modules.NOTIFICATION);
  const failed = await notifications.listNotifications(
    // `status` is a real column but missing from FilterableNotificationProps.
    {
      channel: "email",
      status: NotificationStatus.FAILURE,
      created_at: { $gte: new Date(Date.now() - WINDOW_MS).toISOString() },
    } as Parameters<typeof notifications.listNotifications>[0],
    { take: 100, order: { created_at: "ASC" } },
  );
  let retried = 0;
  // The DTO type omits idempotency_key, but the module returns it.
  for (const n of failed as ((typeof failed)[number] & { idempotency_key?: string | null })[]) {
    const attempts = Number((n.data as { _attempts?: number } | null)?._attempts ?? 1);
    if (!n.idempotency_key || attempts >= MAX_EMAIL_ATTEMPTS) continue;
    retried++;
    await notifications
      .createNotifications({
        to: n.to,
        channel: n.channel,
        template: n.template ?? "",
        data: { ...(n.data ?? {}), _attempts: attempts + 1 },
        idempotency_key: n.idempotency_key,
        trigger_type: n.trigger_type,
        resource_id: n.resource_id,
        resource_type: n.resource_type,
      })
      .catch(() => undefined); // stays failed; the next run tries again
  }
  if (retried) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .info(`[email] retried ${retried} failed email(s)`);
  }
}

export default async function job(container: MedusaContainer) {
  await retryFailedEmails(container);
}

export const config = { name: "retry-failed-emails", schedule: "*/10 * * * *" };
