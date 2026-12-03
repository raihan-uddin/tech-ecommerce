import { z } from "@medusajs/framework/zod";

/**
 * Connectors this installation knows (#432). Launch: email only (#487). A connector lists its
 * secret fields (stored encrypted, write-only) and the zod schema of its public settings.
 * Post-launch connectors (gateways, couriers, SMS) are added here.
 */
export type ConnectorDef = {
  name: string;
  category: "messaging" | "payments" | "couriers" | "analytics";
  secrets: readonly string[];
  settings: z.ZodType<Record<string, unknown>>;
};

export const CONNECTORS = {
  email: {
    name: "Transactional email",
    category: "messaging",
    secrets: ["api_key"],
    settings: z
      .object({
        provider: z.enum(["brevo"]),
        from_email: z.email(),
        from_name: z.string().trim().min(1).max(100),
        reply_to: z.email(),
        // Staff "new order" alerts go here (owner decision: recipients set in admin settings).
        staff_recipients: z.array(z.email()).max(10),
      })
      .partial()
      .strict(),
  },
} satisfies Record<string, ConnectorDef>;

export type ConnectorSlug = keyof typeof CONNECTORS;

export function connectorDef(slug: string): ConnectorDef | null {
  return Object.hasOwn(CONNECTORS, slug) ? CONNECTORS[slug as ConnectorSlug] : null;
}
