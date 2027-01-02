import { z } from "@medusajs/framework/zod";
import { PROPERTY, parseServiceAccount } from "../../lib/google-service-account";
import { META_PIXEL_ID } from "../../lib/meta-capi";
import { PAYMENT_CONNECTORS } from "./payment-connectors";

/**
 * Connectors this installation knows (#432). Launch: email (#487) and GA4 (#549). Every field is a string
 * (the admin screen sends `{values: {key: string}}`); `secret` fields are stored encrypted and
 * never returned. A connector is "configured" when every `required` field has a value.
 * Couriers (Pathao, Steadfast) are below; gateways and SMS are added later.
 */
/** GA4 measurement id, e.g. G-ABC123XYZ9. The storefront checks the same pattern. */
export const GA4_ID = /^G-[A-Z0-9]{4,20}$/;

/**
 * Brevo refuses a longer sender name, and then every email:
 * https://developers.brevo.com/reference/sendtransacemail ("sender": "Maximum length is 70
 * characters"). It also goes into a mail header: no line break or other control character,
 * and none that nobody can see. U+200C and U+200D are allowed: Bangla is written with them.
 */
const SENDER_NAME_MAX = 70;
const HIDDEN = /[\p{Cc}\u200B\u2028\u2029\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/u;
const VISIBLE = /(?![\p{Default_Ignorable_Code_Point}\u2800])[\p{L}\p{N}\p{P}\p{S}]/u;
/** RFC 5321 (4.5.3.1): at most 64 characters before the "@" and 254 in all. */
const fitsMail = (email: string) => email.length <= 254 && email.lastIndexOf("@") <= 64;

// Their বাংলা is in `KNOWN_BN` (admin/lib/sdk.ts).
export const SENDER_NAME_LONG = `The sender name can have at most ${SENDER_NAME_MAX} characters.`;
export const SENDER_NAME_BAD =
  "Write the sender name in normal letters, without line breaks or hidden characters.";
export const REPLY_TO_LONG =
  "The reply-to email is too long: at most 64 characters before the @, and 254 in all.";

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
  category: "messaging" | "payments" | "couriers" | "analytics" | "security";
  /** Permission needed to change this connector, on top of `integrations.keys.edit`. */
  edit_requires?: string;
  fields: readonly FieldDef[];
};

export const CONNECTORS: Record<string, ConnectorDef> = {
  email: {
    name: "Transactional email (Brevo)",
    category: "messaging",
    edit_requires: "staff.manage", // staff invites and password resets go out through it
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
        schema: z
          .string()
          .max(SENDER_NAME_MAX, SENDER_NAME_LONG)
          .refine((name) => !HIDDEN.test(name) && VISIBLE.test(name), SENDER_NAME_BAD),
      },
      {
        key: "reply_to",
        label: "Reply-to email",
        label_bn: "উত্তর পাঠানোর ইমেইল",
        schema: z.email().refine(fitsMail, REPLY_TO_LONG),
      },
    ],
  },
  // Search Console (#587). A read-only service account: staff add its email as a user on the
  // property and paste its JSON key here (encrypted). The shop asks only for webmasters.readonly.
  // Nothing here is sent to the storefront.
  search_console: {
    name: "Google Search Console",
    category: "analytics",
    fields: [
      {
        key: "service_account_json",
        label: "Service account JSON key (read-only access to the property)",
        label_bn: "সার্ভিস অ্যাকাউন্টের JSON কী (প্রোপার্টিতে শুধু দেখার অনুমতি)",
        secret: true,
        required: true,
        schema: z
          .string()
          .max(10_000)
          .refine((raw) => parseServiceAccount(raw) !== null, "a Google service account JSON key"),
      },
      {
        key: "property",
        label: "Property (https://shop/ or sc-domain:shop). Empty uses the shop address.",
        label_bn: "প্রোপার্টি (https://shop/ বা sc-domain:shop)। ফাঁকা থাকলে শপের ঠিকানা।",
        schema: z.string().max(200).regex(PROPERTY, "https://<host>/ or sc-domain:<host>"),
      },
    ],
  },
  // Bing Webmaster (#587). The API key is encrypted. AI Performance citations have no public API,
  // so the SEO page does not call Bing.
  bing_webmaster: {
    name: "Bing Webmaster Tools",
    category: "analytics",
    fields: [
      {
        key: "api_key",
        label: "API key",
        label_bn: "API কী",
        secret: true,
        required: true,
        schema: z.string().min(8).max(500),
      },
    ],
  },
  // Cloudflare Access staff sync: staff invited in the admin are let through the Access login
  // to admin.<domain> automatically. The token needs only "Access: Organizations, Identity
  // Providers, and Groups — Write" (account). It is encrypted and never sent to the storefront.
  cloudflare_access: {
    name: "Cloudflare Access (staff sync)",
    category: "security",
    edit_requires: "staff.manage",
    fields: [
      {
        key: "account_id",
        label: "Cloudflare account ID",
        label_bn: "Cloudflare অ্যাকাউন্ট আইডি",
        required: true,
        schema: z.string().regex(/^[a-f0-9]{32}$/, "a 32-character account ID"),
      },
      {
        key: "group_id",
        label: "Access group ID (the group the admin policy includes)",
        label_bn: "Access গ্রুপ আইডি (যে গ্রুপ অ্যাডমিন পলিসিতে আছে)",
        required: true,
        schema: z
          .string()
          .regex(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/, "a group UUID"),
      },
      {
        key: "api_token",
        label: "API token (Access groups: Write)",
        label_bn: "API টোকেন (Access গ্রুপ: Write)",
        secret: true,
        required: true,
        schema: z.string().min(20).max(200),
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
  // Meta Pixel and Conversions API (issue 558). The pixel id is public (it ships in the page's
  // script) and GET /store/settings/storefront exposes it; the access token is encrypted and used
  // only by lib/meta-capi.ts. Without a token the shop sends browser events only.
  meta: {
    name: "Meta Pixel and Conversions API",
    category: "analytics",
    fields: [
      {
        key: "pixel_id",
        label: "Pixel (dataset) ID, a 15 or 16 digit number",
        label_bn: "পিক্সেল (ডেটাসেট) আইডি, 15 বা 16 সংখ্যার",
        required: true,
        schema: z.string().regex(META_PIXEL_ID, "a pixel id is a number of 15 or 16 digits"),
      },
      {
        key: "access_token",
        label: "Conversions API access token (empty = browser events only)",
        label_bn: "Conversions API অ্যাক্সেস টোকেন (ফাঁকা = শুধু ব্রাউজারের ইভেন্ট)",
        secret: true,
        schema: z
          .string()
          .min(50)
          .max(500)
          .regex(/^[A-Za-z0-9_-]+$/, "paste the token only, without spaces"),
      },
      // Events Manager → Test events. Only while testing: with it set, Meta shows the server
      // events in the test tool instead of counting them.
      {
        key: "test_event_code",
        label: "Test event code (only while testing, e.g. TEST12345)",
        label_bn: "টেস্ট ইভেন্ট কোড (শুধু পরীক্ষার সময়, যেমন TEST12345)",
        schema: z.string().regex(/^TEST\d{1,10}$/, "a test event code looks like TEST12345"),
      },
    ],
  },
  // Online payment gateways, switched off until the client saves keys and turns one on.
  ...PAYMENT_CONNECTORS,
  // Courier APIs (#468, #471). Not used until every required field is saved and the mode is not
  // "off"; until then staff book on the courier's website and paste the tracking number (#624),
  // and that way stays available afterwards.
  pathao: {
    name: "Pathao Courier",
    category: "couriers",
    edit_requires: "staff.manage", // the account decides where collected cash is paid out
    fields: [
      {
        key: "mode",
        label: "Mode (off, sandbox or live)",
        label_bn: "মোড (বন্ধ, স্যান্ডবক্স বা লাইভ)",
        required: true,
        schema: z.enum(["off", "sandbox", "live"]),
      },
      {
        key: "client_id",
        label: "Client ID",
        label_bn: "ক্লায়েন্ট আইডি",
        required: true,
        schema: z.string().min(1).max(200),
      },
      {
        key: "client_secret",
        label: "Client secret",
        label_bn: "ক্লায়েন্ট সিক্রেট",
        secret: true,
        required: true,
        schema: z.string().min(8).max(500),
      },
      {
        key: "username",
        label: "Merchant login email",
        label_bn: "মার্চেন্ট লগইন ইমেইল",
        required: true,
        schema: z.string().min(3).max(200),
      },
      {
        key: "password",
        label: "Merchant login password",
        label_bn: "মার্চেন্ট লগইন পাসওয়ার্ড",
        secret: true,
        required: true,
        schema: z.string().min(1).max(500),
      },
      {
        key: "store_id",
        label: "Pathao store ID (pickup point)",
        label_bn: "Pathao স্টোর আইডি (পিকআপ পয়েন্ট)",
        required: true,
        schema: z.string().regex(/^\d{1,12}$/, "the store ID is a number"),
      },
      {
        key: "default_weight_kg",
        label: "Parcel weight in kg (0.5 to 10; 0.5 when empty)",
        label_bn: "পার্সেলের ওজন, কেজিতে (0.5 থেকে 10; ফাঁকা থাকলে 0.5)",
        schema: z
          .string()
          .regex(/^\d{1,2}(\.\d)?$/, "a weight looks like 0.5 or 2")
          .refine((v) => Number(v) >= 0.5 && Number(v) <= 10, "between 0.5 and 10 kg"),
      },
      // Webhook (optional): Pathao then tells the store at once that a parcel moved. The three
      // values are typed or shown on Pathao's Developer API page, under Webhook Integration.
      {
        key: "webhook_secret",
        label: "Webhook secret (the one typed on Pathao's Webhook Integration page)",
        label_bn: "ওয়েবহুক সিক্রেট (Pathao-এর Webhook Integration পেজে যেটি লেখা হয়েছে)",
        secret: true,
        schema: z.string().min(16).max(200),
      },
      {
        key: "webhook_header_name",
        label: "Webhook answer header name (shown by Pathao)",
        label_bn: "ওয়েবহুকের উত্তরের হেডারের নাম (Pathao দেখায়)",
        schema: z
          .string()
          .regex(/^[A-Za-z0-9-]{1,100}$/, "a header name: letters, digits, hyphens"),
      },
      {
        key: "webhook_header_value",
        label: "Webhook answer header value (shown by Pathao)",
        label_bn: "ওয়েবহুকের উত্তরের হেডারের মান (Pathao দেখায়)",
        secret: true,
        schema: z.string().regex(/^[\x21-\x7e]{1,200}$/, "a header value without spaces"),
      },
    ],
  },
  steadfast: {
    name: "Steadfast Courier",
    category: "couriers",
    edit_requires: "staff.manage", // the account decides where collected cash is paid out
    fields: [
      // Steadfast documents no test environment: "live" books real parcels.
      {
        key: "mode",
        label: "Mode (off or live)",
        label_bn: "মোড (বন্ধ বা লাইভ)",
        required: true,
        schema: z.enum(["off", "live"]),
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
        key: "secret_key",
        label: "Secret key",
        label_bn: "সিক্রেট কী",
        secret: true,
        required: true,
        schema: z.string().min(8).max(500),
      },
    ],
  },
  // RedX (#474). The sandbox has its own host and token (RedX's developer page shows both).
  redx: {
    name: "RedX",
    category: "couriers",
    edit_requires: "staff.manage", // the account decides where collected cash is paid out
    fields: [
      {
        key: "mode",
        label: "Mode (off, sandbox or live)",
        label_bn: "মোড (বন্ধ, স্যান্ডবক্স বা লাইভ)",
        required: true,
        schema: z.enum(["off", "sandbox", "live"]),
      },
      {
        key: "api_token",
        label: "API token (from RedX's developer page, for the chosen mode)",
        label_bn: "API টোকেন (RedX-এর ডেভেলপার পেজ থেকে, নির্বাচিত মোডের জন্য)",
        secret: true,
        required: true,
        schema: z.string().regex(/^[\x21-\x7e]{20,2000}$/, "the token, without spaces"),
      },
      {
        key: "pickup_store_id",
        label: "Pickup store ID (empty: RedX's default pickup store)",
        label_bn: "পিকআপ স্টোর আইডি (ফাঁকা থাকলে RedX-এর ডিফল্ট পিকআপ স্টোর)",
        schema: z.string().regex(/^\d{1,12}$/, "the pickup store ID is a number"),
      },
      {
        key: "default_weight_g",
        label: "Parcel weight in grams (500 when empty)",
        label_bn: "পার্সেলের ওজন, গ্রামে (ফাঁকা থাকলে 500)",
        schema: z
          .string()
          .regex(/^\d{2,5}$/, "a weight in grams looks like 500")
          .refine((v) => Number(v) >= 50 && Number(v) <= 50000, "between 50 and 50000 grams"),
      },
      // Webhook (optional): RedX then tells the store at once that a parcel moved. The token is
      // made up here and goes at the end of the callback address saved on RedX's page.
      {
        key: "webhook_token",
        label: "Webhook token (your own; goes in the callback address as ?token=…)",
        label_bn: "ওয়েবহুক টোকেন (নিজের তৈরি; কলব্যাক ঠিকানায় ?token=… হিসেবে বসে)",
        secret: true,
        schema: z.string().regex(/^[A-Za-z0-9_-]{24,200}$/, "24+ letters, digits, - or _"),
      },
    ],
  },
  // eCourier (#480). Staging and live each have their own keys (eCourier gives them on request).
  ecourier: {
    name: "eCourier",
    category: "couriers",
    edit_requires: "staff.manage", // the account decides where collected cash is paid out
    fields: [
      {
        key: "mode",
        label: "Mode (off, sandbox or live)",
        label_bn: "মোড (বন্ধ, স্যান্ডবক্স বা লাইভ)",
        required: true,
        schema: z.enum(["off", "sandbox", "live"]),
      },
      {
        key: "api_key",
        label: "API key",
        label_bn: "API কী",
        secret: true,
        required: true,
        schema: z.string().regex(/^[\x21-\x7e]{4,200}$/, "the key, without spaces"),
      },
      {
        key: "api_secret",
        label: "API secret",
        label_bn: "API সিক্রেট",
        secret: true,
        required: true,
        schema: z.string().regex(/^[\x21-\x7e]{4,200}$/, "the secret, without spaces"),
      },
      {
        key: "user_id",
        label: "User ID (the eCourier login ID)",
        label_bn: "ইউজার আইডি (eCourier-এর লগইন আইডি)",
        required: true,
        schema: z.string().regex(/^[\x21-\x7e]{2,60}$/, "the login ID, without spaces"),
      },
      {
        key: "package_code",
        label: "Package code (from eCourier's package list, like #2505)",
        label_bn: "প্যাকেজ কোড (eCourier-এর প্যাকেজ তালিকা থেকে, যেমন #2505)",
        required: true,
        schema: z.string().regex(/^#?[A-Za-z0-9_-]{1,20}$/, "a package code looks like #2505"),
      },
    ],
  },
};

export function connectorDef(slug: string): ConnectorDef | null {
  return Object.hasOwn(CONNECTORS, slug) ? CONNECTORS[slug]! : null;
}
