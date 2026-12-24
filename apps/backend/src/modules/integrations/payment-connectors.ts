import { z } from "@medusajs/framework/zod";
import { readPrivateKey, readPublicKey } from "../../lib/payments/nagad";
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
  // Nagad (#503). The two keys are long: the merchant's own RSA private key and Nagad's public
  // key from its merchant portal, pasted as shown there (with or without the BEGIN/END lines).
  nagad: {
    name: "Nagad (online payment)",
    category: "payments",
    edit_requires: "staff.manage",
    fields: [
      ...gatewaySwitch,
      {
        key: "merchant_id",
        label: "Merchant ID",
        label_bn: "মার্চেন্ট আইডি",
        required: true,
        schema: z.string().regex(/^[0-9A-Za-z]{5,20}$/, "letters and digits only"),
      },
      {
        key: "merchant_private_key",
        label: "Merchant private key",
        label_bn: "মার্চেন্ট প্রাইভেট কী",
        secret: true,
        required: true,
        schema: z
          .string()
          .max(5000)
          .refine(
            (v) => !!readPrivateKey(v),
            "not a readable RSA private key of 2048 bits or more",
          ),
      },
      {
        key: "nagad_public_key",
        label: "Nagad public key",
        label_bn: "Nagad পাবলিক কী",
        required: true,
        schema: z
          .string()
          .max(2000)
          .refine((v) => !!readPublicKey(v), "not a readable RSA public key of 2048 bits or more"),
      },
      // Sent with every call as X-KM-IP-V4. Guide differs, ask Nagad: the guide (5.2.2) calls that
      // header the client's IP; the portal registers the merchant server's address separately.
      {
        key: "server_ip",
        label: "Server public IP address",
        label_bn: "সার্ভারের পাবলিক আইপি ঠিকানা",
        required: true,
        schema: z.ipv4(),
      },
      // Nagad's guide says SHA1withRSA; published integrations sign with SHA256withRSA, the
      // default. Change it only if Nagad's sandbox answers "Failed to verify signature".
      {
        key: "signature",
        label: "Request signature (sha256 or sha1)",
        label_bn: "রিকোয়েস্ট সিগনেচার (sha256 বা sha1)",
        schema: z.enum(["sha256", "sha1"]),
      },
    ],
  },
};
