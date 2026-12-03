import { z } from "@medusajs/framework/zod";

/**
 * Connectors this installation knows (#432). Launch: email only (#487). Every field is a string
 * (the admin screen sends `{values: {key: string}}`); `secret` fields are stored encrypted and
 * never returned. A connector is "configured" when every `required` field has a value.
 * Post-launch connectors (gateways, couriers, SMS) are added here.
 */
export type FieldDef = {
  key: string;
  label: string;
  secret?: boolean;
  required?: boolean;
  schema: z.ZodType<string>;
};

export type ConnectorDef = {
  name: string;
  category: "messaging" | "payments" | "couriers" | "analytics";
  fields: readonly FieldDef[];
};

export const CONNECTORS: Record<string, ConnectorDef> = {
  email: {
    name: "Transactional email (Brevo)",
    category: "messaging",
    fields: [
      { key: "provider", label: "Provider", required: true, schema: z.enum(["brevo"]) },
      // sandbox = Brevo validates but delivers nothing (X-Sib-Sandbox: drop); live = real mail.
      {
        key: "mode",
        label: "Mode (sandbox or live)",
        required: true,
        schema: z.enum(["sandbox", "live"]),
      },
      {
        key: "api_key",
        label: "API key",
        secret: true,
        required: true,
        schema: z.string().min(8).max(500),
      },
      { key: "from_email", label: "Sender email", required: true, schema: z.email() },
      {
        key: "from_name",
        label: "Sender name",
        required: true,
        schema: z.string().min(1).max(100),
      },
      { key: "reply_to", label: "Reply-to email", schema: z.email() },
    ],
  },
};

export function connectorDef(slug: string): ConnectorDef | null {
  return Object.hasOwn(CONNECTORS, slug) ? CONNECTORS[slug]! : null;
}
