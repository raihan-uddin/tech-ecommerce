import type { ExecArgs } from "@medusajs/framework/types";
import { BREVO_API } from "../../src/lib/email/brevo";
import { queueEmail } from "../../src/lib/email/order-emails";

/**
 * `medusa exec` script for email-interrupted.spec.ts: a worker that queues one staff alert and is
 * killed (SIGKILL) at the moment the email is with Brevo. It prints the key Brevo was given.
 */
export default async function sendAndDie({ container, args }: ExecArgs) {
  const realFetch = global.fetch;
  global.fetch = (async (url: string, init?: RequestInit) => {
    if (!String(url).startsWith(BREVO_API)) return realFetch(url, init);
    const { headers } = JSON.parse(String(init!.body));
    process.stdout.write(`BREVO ${headers.idempotencyKey}\n`, () =>
      process.kill(process.pid, "SIGKILL"),
    );
    return new Promise(() => {});
  }) as typeof fetch;
  await queueEmail(container, {
    to: "killed@example.test",
    template: "staff-new-order",
    ref: { order_id: args[0]!, locale: "en" },
    idempotency_key: "killed",
    trigger: "order.placed",
  });
}
