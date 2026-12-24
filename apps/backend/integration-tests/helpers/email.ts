import type { MedusaContainer } from "@medusajs/framework/types";
import { BREVO_API } from "../../src/lib/email/brevo";
import { CONNECTORS } from "../../src/modules/integrations/catalog";
import { prepareValues } from "../../src/modules/integrations/service";
import { updateConnectorWorkflow } from "../../src/workflows/integrations/update-connector";

/** Saves the `email` connector the way the admin route does: validate + encrypt, then the workflow. */
export async function configureEmail(container: MedusaContainer) {
  const { settings, secrets } = prepareValues("email", CONNECTORS.email!, {
    provider: "brevo",
    mode: "sandbox",
    api_key: ["test", "api", "key", "0".repeat(16), "ABCD"].join("-"),
    from_email: "orders@example.test",
    from_name: "Test Shop",
  });
  await updateConnectorWorkflow(container).run({
    input: { slug: "email", actor: { user_id: null, role: null }, settings, secrets },
  });
}

export type SentEmail = {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Brevo's `attachment` (issue 603): name + base64 content. */
  attachment?: { name: string; content: string }[];
  /** The email's own headers (issue 1738): the one-click unsubscribe. */
  headers?: Record<string, string>;
};

/**
 * Brevo is mocked: no email leaves the test; other fetch calls pass through. Set `down` to make
 * Brevo answer 503. Undo with `jest.restoreAllMocks()`.
 */
export function mockBrevo() {
  const realFetch = global.fetch;
  const brevo = { sent: [] as SentEmail[], down: false };
  jest.spyOn(global, "fetch").mockImplementation(async (url, init) => {
    if (!String(url).startsWith(BREVO_API)) return realFetch(url, init);
    if (brevo.down) return new Response("{}", { status: 503 });
    const body = JSON.parse(String(init!.body));
    brevo.sent.push({
      to: body.to[0].email,
      subject: body.subject,
      text: body.textContent,
      html: body.htmlContent,
      ...(body.headers && { headers: body.headers }),
      ...(body.attachment && { attachment: body.attachment }),
    });
    return new Response(JSON.stringify({ messageId: `<m${brevo.sent.length}@test>` }), {
      status: 201,
    });
  });
  return brevo;
}
