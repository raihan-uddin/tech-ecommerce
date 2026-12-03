import { z } from "@medusajs/framework/zod";
import { PAYMENT_CONNECTORS } from "./payment-connectors";

/**
 * Connectors this installation knows (#432). Launch: email (#487) and GA4 (#549). Every field is a string
 * (the admin screen sends `{values: {key: string}}`); `secret` fields are stored encrypted and
 * never returned. A connector is "configured" when every `required` field has a value.
 * Post-launch connectors (gateways, couriers, SMS) are added here.
 */
/** GA4 measurement id, e.g. G-ABC123XYZ9. The storefront checks the same pattern. */
export const GA4_ID = /^G-[A-Z0-9]{4,20}$/;

export type FieldDef = {
  key: string;
  label: string;
  /** The same label in বাংলা, for the admin's language switch. */
  label_bn: string;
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
      {
        key: "provider",
        label: "Provider",
        label_bn: "প্রোভাইডার",
        required: true,
        schema: z.enum(["brevo"]),
      },
      // sandbox = Brevo validates but delivers nothing (X-Sib-Sandbox: drop); live = real mail.
      {
        key: "mode",
        label: "Mode (sandbox or live)",
        label_bn: "মোড (স্যান্ডবক্স বা লাইভ)",
        required: true,
        schema: z.enum(["sandbox", "live"]),
      },
      {
        key: "api_key",
        label: "API key",
        label_bn: "API কী",
        secret: true,
        required: true,
        schema: z.string().min(8).max(500),
      },
      {
        key: "from_email",
        label: "Sender email",
        label_bn: "প্রেরকের ইমেইল",
        required: true,
        schema: z.email(),
      },
      {
        key: "from_name",
        label: "Sender name",
        label_bn: "প্রেরকের নাম",
        required: true,
        schema: z.string().min(1).max(100),
      },
      {
        key: "reply_to",
        label: "Reply-to email",
        label_bn: "উত্তর পাঠানোর ইমেইল",
        schema: z.email(),
      },
    ],
  },
  // GA4 (#549): the measurement id is public (it ships in every page's script), so it is a plain
  // setting, and GET /store/settings/storefront exposes it to the storefront. Nothing else here.
  ga4: {
    name: "Google Analytics 4",
    category: "analytics",
    fields: [
      {
        key: "measurement_id",
        label: "Measurement ID (G-XXXXXXXXXX)",
        label_bn: "মেজারমেন্ট আইডি (G-XXXXXXXXXX)",
        required: true,
        schema: z.string().regex(GA4_ID, "a GA4 measurement id looks like G-XXXXXXXXXX"),
      },
    ],
  },
  // Online payment gateways, switched off until the client saves keys and turns one on.
  ...PAYMENT_CONNECTORS,
};

export function connectorDef(slug: string): ConnectorDef | null {
  return Object.hasOwn(CONNECTORS, slug) ? CONNECTORS[slug]! : null;
}
