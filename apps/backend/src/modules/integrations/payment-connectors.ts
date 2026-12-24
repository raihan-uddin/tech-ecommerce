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
      // Staff approve every refund in admin. off (the default) = it is only recorded and they send
      // the money from the merchant panel; on = SSLCOMMERZ's refund API is asked to send it.
      {
        key: "refund_api",
        label:
          "Send approved refunds through SSLCOMMERZ (on: the shop sends each refund staff approve in admin; off: staff send it from the merchant panel)",
        label_bn:
          "অনুমোদিত রিফান্ড SSLCOMMERZ দিয়ে পাঠান (চালু: স্টাফ অ্যাডমিনে যে রিফান্ড অনুমোদন করেন, শপ সেটি পাঠায়; বন্ধ: স্টাফ মার্চেন্ট প্যানেল থেকে পাঠান)",
        schema: z.enum(["off", "on"]),
      },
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
      // No refund happens by itself. off (the default) = a refund staff approve in admin is only
      // recorded and they send the money from the merchant panel; on = bKash's Refund API sends it.
      {
        key: "refund_api",
        label:
          "Send approved refunds through bKash (on: the shop sends each refund staff approve in admin; off: staff send it from the merchant panel)",
        label_bn:
          "অনুমোদিত রিফান্ড বিকাশের মাধ্যমে পাঠান (চালু: স্টাফ অ্যাডমিনে যে রিফান্ড অনুমোদন করেন শপ সেটি পাঠায়; বন্ধ: স্টাফ মার্চেন্ট প্যানেল থেকে পাঠান)",
        schema: z.enum(["off", "on"]),
      },
    ],
  },
};
