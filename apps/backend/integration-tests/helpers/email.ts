import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { emailHash } from "../../src/lib/email-opt-out";
import type { EmailTopic } from "../../src/modules/email-change/models/email-opt-out";
import { BREVO_API } from "../../src/lib/email/brevo";
import { CONNECTORS } from "../../src/modules/integrations/catalog";
import { prepareValues } from "../../src/modules/integrations/service";
import { updateConnectorWorkflow } from "../../src/workflows/integrations/update-connector";

/** Saves the `email` connector the way the admin route does: validate + encrypt, then the workflow. */
export async function configureEmail(
  container: MedusaContainer,
  mode: "sandbox" | "live" = "sandbox",
) {
  const { settings, secrets } = prepareValues("email", CONNECTORS.email!, {
    provider: "brevo",
    mode,
    api_key: ["test", "api", "key", "0".repeat(16), "ABCD"].join("-"),
    from_email: "orders@example.test",
    from_name: "Test Shop",
  });
  await updateConnectorWorkflow(container).run({
    input: { slug: "email", actor: { user_id: null, role: null }, settings, secrets },
  });
}

/** Someone stopped these emails (issues 1738, 1718): the row the link in an email writes. */
export async function stopEmails(container: MedusaContainer, email: string, topics: EmailTopic[]) {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
  for (const topic of topics) {
    await pg.raw(`insert into email_opt_out (id, email_hash, topic) values (?, ?, ?)`, [
      `emout_test_${topic}`,
      emailHash(email),
      topic,
    ]);
  }
}

export type SentEmail = {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** The sender's name. */
  from: string;
  /** Brevo's `attachment` (issue 603): name + base64 content. */
  attachment?: { name: string; content: string }[];
  /** The email's own headers (issue 1738): the one-click unsubscribe. */
  headers?: Record<string, string>;
};

/**
 * Brevo is mocked: no email leaves the test; other fetch calls pass through. Set `down` to make
 * Brevo answer 503, or "timeout" for no answer at all. Undo with `jest.restoreAllMocks()`.
 */
export function mockBrevo() {
  const realFetch = global.fetch;
  const brevo = { sent: [] as SentEmail[], down: false as boolean | "timeout" };
  jest.spyOn(global, "fetch").mockImplementation(async (url, init) => {
    if (!String(url).startsWith(BREVO_API)) return realFetch(url, init);
    if (brevo.down === "timeout") throw new DOMException("too slow", "TimeoutError");
    if (brevo.down) return new Response("{}", { status: 503 });
    const body = JSON.parse(String(init!.body));
    brevo.sent.push({
      to: body.to[0].email,
      subject: body.subject,
      text: body.textContent,
      html: body.htmlContent,
      from: body.sender.name,
      ...(body.headers && { headers: body.headers }),
      ...(body.attachment && { attachment: body.attachment }),
    });
    return new Response(JSON.stringify({ messageId: `<m${brevo.sent.length}@test>` }), {
      status: 201,
    });
  });
  return brevo;
}
