import { z } from "@medusajs/framework/zod";
import type { ConnectorDef, FieldDef } from "./catalog";

// Online payment gateways (#494, #500, #506). Every one ships switched off: a method shows at
// checkout only when its switch is "on" AND every required key is saved. The client enters the
// keys in Admin → Settings → Business & legal → Integrations; they are never in git or env files.
// Every gateway is Owner only (`edit_requires`): its keys decide where the money goes.

const gatewaySwitch: FieldDef[] = [
  {
    key: "enabled",
    label: "Show at checkout (on or off)",
    label_bn: "চেকআউটে দেখান (চালু বা বন্ধ)",
    schema: z.enum(["off", "on"]),
  },
  // sandbox = the gateway's test system (no real money); live = real payments.
  {
    key: "mode",
    label: "Mode (sandbox or live)",
    label_bn: "মোড (স্যান্ডবক্স বা লাইভ)",
    required: true,
    schema: z.enum(["sandbox", "live"]),
  },
];

const credential = (key: string, label: string, label_bn: string, secret = true): FieldDef => ({
  key,
  label,
  label_bn,
  secret,
  required: true,
  schema: z.string().min(2).max(500),
});

export const PAYMENT_CONNECTORS: Record<string, ConnectorDef> = {
  sslcommerz: {
    name: "SSLCOMMERZ (cards, mobile and net banking)",
    category: "payments",
    edit_requires: "staff.manage",
    fields: [
      ...gatewaySwitch,
      credential("store_id", "Store ID", "স্টোর আইডি", false),
      credential("store_password", "Store password", "স্টোর পাসওয়ার্ড"),
    ],
  },
  bkash: {
    name: "bKash (tokenised checkout)",
    category: "payments",
    edit_requires: "staff.manage",
    fields: [
      ...gatewaySwitch,
      credential("username", "Username", "ইউজারনেম", false),
      credential("password", "Password", "পাসওয়ার্ড"),
      credential("app_key", "App key", "অ্যাপ কী"),
      credential("app_secret", "App secret", "অ্যাপ সিক্রেট"),
    ],
  },
};
