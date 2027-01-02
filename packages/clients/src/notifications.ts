/**
 * Notification templates (issue 368). One shop setting, shared by the save check, the admin
 * preview and the senders. A missing channel means today's behaviour: email uses the built-in
 * message, SMS and push send nothing. No imports, so every app can load it.
 *
 * Bodies are plain text with `{variable}` placeholders. Variables are filled from an allow-list
 * per event. HTML is escaped, including the template text, so a name cannot inject markup.
 */
import { z } from "zod";

export const NOTIFICATION_CHANNELS = ["email", "sms", "push"] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export const NOTIFICATION_EVENTS = [
  "order_placed",
  "order_edited",
  "order_shipped",
  "order_out_for_delivery",
  "order_delivered",
  "order_delivery_failed",
  "order_cancelled",
  "order_ready_for_pickup",
  "back_in_stock",
  "price_drop",
  "password_reset",
  "staff_password_reset",
  "staff_invite",
  "review_request",
] as const;
export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number];

/** Events a sender already emits. An event without one is stored only and shown as "Not sent yet". */
export const EVENT_HAS_SENDER: Record<NotificationEvent, boolean> = {
  order_placed: true,
  order_edited: true,
  order_shipped: true,
  order_out_for_delivery: true,
  order_delivered: true,
  order_delivery_failed: true,
  order_cancelled: true,
  order_ready_for_pickup: true,
  back_in_stock: true,
  price_drop: true,
  password_reset: true,
  staff_password_reset: true,
  staff_invite: true,
  review_request: true,
};

export const EVENT_LABELS: Record<NotificationEvent, { en: string; bn: string }> = {
  order_placed: { en: "Order placed", bn: "অর্ডার গ্রহণ" },
  order_edited: { en: "Order changed", bn: "অর্ডার পরিবর্তন" },
  order_shipped: { en: "Order shipped", bn: "অর্ডার পাঠানো হয়েছে" },
  order_out_for_delivery: { en: "Out for delivery", bn: "ডেলিভারি দিতে বের হয়েছে" },
  order_delivered: { en: "Order delivered", bn: "অর্ডার ডেলিভারি" },
  order_delivery_failed: { en: "Delivery attempt failed", bn: "ডেলিভারির চেষ্টা ব্যর্থ হয়েছে" },
  order_cancelled: { en: "Order cancelled", bn: "অর্ডার বাতিল" },
  order_ready_for_pickup: { en: "Ready for pickup", bn: "পিকআপের জন্য প্রস্তুত" },
  back_in_stock: { en: "Back in stock", bn: "আবার স্টকে" },
  price_drop: { en: "Price drop", bn: "দাম কমেছে" },
  password_reset: { en: "Password reset", bn: "পাসওয়ার্ড রিসেট" },
  staff_password_reset: { en: "Staff password reset", bn: "স্টাফ পাসওয়ার্ড রিসেট" },
  staff_invite: { en: "Staff invite", bn: "স্টাফ আমন্ত্রণ" },
  review_request: { en: "Review request", bn: "রিভিউয়ের অনুরোধ" },
};

export const CHANNEL_LABELS: Record<NotificationChannel, { en: string; bn: string }> = {
  email: { en: "Email", bn: "ইমেইল" },
  sms: { en: "SMS", bn: "এসএমএস" },
  push: { en: "Push", bn: "পুশ" },
};

const ORDER = ["customer_name", "order_no", "total", "store_name"] as const;
const SHIPPED = [...ORDER, "tracking_url", "courier", "tracking_number"] as const;

/** Allow-list of `{variable}` names per event. Anything else is refused on save. */
export const EVENT_VARIABLES = {
  order_placed: ORDER,
  order_edited: ORDER,
  order_shipped: SHIPPED,
  order_out_for_delivery: SHIPPED,
  order_delivered: ORDER,
  order_delivery_failed: SHIPPED,
  order_cancelled: ORDER,
  order_ready_for_pickup: ORDER,
  back_in_stock: ["customer_name", "product_name", "product_url", "price", "store_name"],
  price_drop: [
    "customer_name",
    "product_name",
    "product_url",
    "price",
    "alert_price",
    "store_name",
  ],
  password_reset: ["customer_name", "reset_url", "store_name", "ttl_minutes"],
  staff_password_reset: ["reset_url", "store_name", "ttl_minutes"],
  staff_invite: ["invite_url", "role", "store_name", "expires_at"],
  review_request: ["customer_name", "order_no", "product_name", "review_url", "store_name"],
} as const satisfies Record<NotificationEvent, readonly string[]>;

export const SUBJECT_MAX = 200;
export const BODY_MAX = 4000;

export type Locale = "en" | "bn";
export type TextPair = { en: string; bn: string };
export type EmailChannel = { enabled: boolean; subject: TextPair; body: TextPair };
export type TextChannel = { enabled: boolean; body: TextPair };
export type EventChannels = {
  email?: EmailChannel;
  sms?: TextChannel;
  push?: TextChannel;
};
export type NotificationsSettings = {
  templates: Partial<Record<NotificationEvent, EventChannels>>;
  /** Days between delivery and the review request (issue 559); absent = the default. */
  review_request_days?: number;
  /**
   * When the review request email was last switched on (ISO time). Set by the server on save,
   * never by the caller: only orders delivered after it are asked.
   */
  review_request_since?: string;
};

export const REVIEW_REQUEST_DAYS = { default: 3, min: 1, max: 30 } as const;

/** Days after delivery the review request is sent: the saved value, else the default. */
export function reviewRequestDays(saved: NotificationsSettings | null | undefined): number {
  return saved?.review_request_days ?? REVIEW_REQUEST_DAYS.default;
}

const PLACEHOLDER = /\{([a-z_]+)\}/g;

/** Why this text cannot be saved, or null. Empty is fine. */
export function variableProblem(event: NotificationEvent, template: string): string | null {
  const allowed: readonly string[] = EVENT_VARIABLES[event];
  for (const [, name] of template.matchAll(PLACEHOLDER)) {
    if (!allowed.includes(name!)) {
      return `unknown variable {${name}}; use ${allowed.map((v) => `{${v}}`).join(", ")}`;
    }
  }
  if (/[{}]/.test(template.replace(PLACEHOLDER, ""))) {
    return "a { or } that is not part of a {variable}";
  }
  return null;
}

function checkedText(event: NotificationEvent, max: number) {
  return z
    .string()
    .max(max)
    .superRefine((text, ctx) => {
      const problem = variableProblem(event, text);
      if (problem) ctx.addIssue({ code: "custom", message: problem });
    });
}

const pair = (event: NotificationEvent, max: number) =>
  z.strictObject({ en: checkedText(event, max), bn: checkedText(event, max) });

/** Events whose message is useless without its link: an enabled, non-blank body must use it. */
export const REQUIRED_URL_VARIABLE: Partial<Record<NotificationEvent, string>> = {
  password_reset: "reset_url",
  staff_password_reset: "reset_url",
  staff_invite: "invite_url",
  review_request: "review_url",
};

function eventChannels(event: NotificationEvent) {
  const required = REQUIRED_URL_VARIABLE[event];
  return z
    .strictObject({
      email: z
        .strictObject({
          enabled: z.boolean(),
          subject: pair(event, SUBJECT_MAX),
          body: pair(event, BODY_MAX),
        })
        .optional(),
      sms: z.strictObject({ enabled: z.boolean(), body: pair(event, BODY_MAX) }).optional(),
      push: z.strictObject({ enabled: z.boolean(), body: pair(event, BODY_MAX) }).optional(),
    })
    .superRefine((channels, ctx) => {
      if (!required) return;
      for (const channel of NOTIFICATION_CHANNELS) {
        const row = channels[channel];
        if (!row?.enabled) continue;
        for (const locale of ["en", "bn"] as const) {
          const body = row.body[locale];
          if (body.trim() && !body.includes(`{${required}}`)) {
            ctx.addIssue({
              code: "custom",
              path: [channel, "body", locale],
              message: `the message must include {${required}}`,
            });
          }
        }
      }
    });
}

export const notificationsSettingsSchema = z.strictObject({
  templates: z
    .strictObject(
      Object.fromEntries(
        NOTIFICATION_EVENTS.map((event) => [event, eventChannels(event).optional()]),
      ) as {
        [K in NotificationEvent]: z.ZodOptional<ReturnType<typeof eventChannels>>;
      },
    )
    .default({}),
  review_request_days: z
    .number()
    .int()
    .min(REVIEW_REQUEST_DAYS.min)
    .max(REVIEW_REQUEST_DAYS.max)
    .optional(),
  review_request_since: z.string().max(40).optional(),
});

// A web address typed in a message: only the shop's own website, and only written the plain way,
// so that every mail and SMS app and every browser reads the same address. An app makes a link of a
// bare "name.com" too, so that counts. Links in `{..._url}` are made by the server.
// Customers type names and addresses of any length: no pattern here may look at a text twice.

/**
 * What a name in an address is written with: letters and digits of every script, and every sign
 * outside ASCII ("i❤.ws" is a website).
 */
const NAME_CHAR = "[^\\0-,./:-@[-`{-\\x7f\\s\\uE000\\uE001]";
const LABEL = `(?:${NAME_CHAR}|\\uE000[a-z_]+\\uE001)`;
/** A letter of another script than Bangla: "মো.রহিম" is a name, "shop.рф" an address. */
const LETTER = "(?:(?!\\p{Script=Bengali})[\\p{L}\\p{M}])";
/** A variable that can be a word; a number or a link cannot end a domain name. */
const WORD_VARIABLE = "\\uE000(?!order_no|total|price|alert_price|[a-z_]*_url)[a-z_]+\\uE001";
const ENDING =
  `(?:xn--[a-z\\d-]+|${LETTER}{2,}(?![a-z\\d])|(?!\\p{Script=Latin})${LETTER}` +
  `|(?:বাংলা|ভারত|ভাৰত)(?![\\p{L}\\p{M}])|${WORD_VARIABLE})`;
/**
 * What may be an address: with a scheme, an email address, a domain name (from its first word on,
 * never again at its later full stops), or an IP address.
 */
const ADDRESS =
  "(?<scheme>(?<![a-z])(?:[a-z][a-z\\d+-]{0,30}:[/\\\\]{2}|https?:(?=\\S)))" +
  "|(?<email>(?<![\\p{L}\\p{M}\\p{N}._%+-])[a-z\\d._%+-]+@(?:[a-z\\d-]+\\.)+[a-z]{2,}(?![a-z\\d]))" +
  `|(?<name>(?<!${NAME_CHAR}|\\uE001)(?<!(?:${NAME_CHAR}|\\uE001)\\.)(?:${LABEL}+\\.)+${ENDING})` +
  `|(?<![\\p{L}\\p{M}\\p{N}\\uE001-])(?:\\d{1,3}\\.){3}\\d{1,3}(?!\\d)`;
const FIRST_ADDRESS = new RegExp(ADDRESS, "iu");
const ALL_ADDRESSES = new RegExp(ADDRESS, "giu");
const BEFORE_ENDING = new RegExp(`\\.(?=${ENDING})`, "giu");
/** Characters that show nothing; not a joiner inside a Bangla word, which is normal spelling. */
const JOINER = /(?<=\p{Script=Bengali})[\u200C\u200D](?=\p{Script=Bengali})/u;
const INVISIBLE = new RegExp(
  `(?!${JOINER.source})[\\p{Cf}\\p{Cc}\\p{Default_Ignorable_Code_Point}]`,
  "gu",
);
const JOINERS = new RegExp(JOINER.source, "gu");
/** The rest of a web address. It ends at the first other character, and the check goes on there. */
const PATH = /^[/?#][a-z\d\-._~$&+=:@%/?#\uE000\uE001]*/i;
/** Right after a bare domain name these make it another address. */
const GOES_ON =
  /^(?:[@\\%_]|[.&+-]*(?:\uE000|(?!\p{Script=Bengali})[\p{L}\p{M}\p{N}])|[.&+-]*\.\p{S})/u;

/** As an app or a browser reads it: "．" and "。" are a full stop. */
const plain = (text: string) => text.normalize("NFKC").replace(/[。｡]/g, ".");

/** Without the punctuation at its end. */
function withoutEnd(text: string): string {
  const chars = [...text];
  while (chars.length && /[\p{P}\p{S}]/u.test(chars.at(-1)!)) chars.pop();
  return chars.join("");
}

/** The first address in `word` that is not on `own`, or null. */
function otherAddress(word: string, own: (host: string) => boolean): string | null {
  for (let rest = word; ;) {
    const match = FIRST_ADDRESS.exec(rest);
    if (!match) return null;
    const refused = () => withoutEnd(rest.slice(match.index)).replace(/\uE000(.*?)\uE001/g, "{$1}");
    const { scheme, email } = match.groups!;
    let after = rest.slice(match.index + match[0].length);
    if (email) {
      if (/^(?:[/@\\%_\uE000]|[:?#][^\p{P}\p{S}])/u.test(after)) return refused();
    } else {
      let host = match[0];
      if (scheme) {
        const all = /^[^/?#]*/.exec(after)![0];
        // Everything up to the path: a browser may read another website than the eye.
        const site = all.length < after.length ? all : withoutEnd(all);
        if (!site && !after.slice(all.length)) return null; // "https://" and no more
        if (!/^https?:\/\/$/i.test(scheme) || !/^[a-z\d.-]+(?::\d+)?$/i.test(site)) {
          return refused();
        }
        host = site.replace(/:\d+$/, "");
        after = after.slice(site.length);
      } else {
        after = after.replace(/^:\d+/, "");
        // “shop.example”: a quotation mark or a dash before it.
        host = host.replace(/^\p{P}+/u, "");
      }
      const url = `https://${host}`;
      if (!/^[a-z\d.-]+$/i.test(host) || !URL.canParse(url) || !own(new URL(url).hostname)) {
        return refused();
      }
      if (!scheme && GOES_ON.test(after)) return refused();
      const path = PATH.exec(after)?.[0] ?? "";
      // A second address in the path; one in the query is a value.
      if (/:\/\//.test(path.replace(/\?[^#]*/, ""))) return refused();
      after = after.slice(path.length);
    }
    rest = after;
  }
}

/**
 * The web addresses in a text that are not on `hosts` (domain names; their subdomains count too),
 * as typed. Email addresses are none.
 */
export function otherAddresses(template: string, hosts: readonly string[]): string[] {
  const own = (host: string) => hosts.some((h) => host === h || host.endsWith(`.${h}`));
  const words = template
    .replace(/[\uE000\uE001]/g, "")
    .replace(JOINERS, "")
    // A variable stands for some text: "{store_name}.com" is an address.
    .replace(PLACEHOLDER, "\uE000$1\uE001")
    .split(/[^\S\uFEFF]+/);
  return words.flatMap((word) => {
    const visible = word.replace(INVISIBLE, "");
    // An address with a character that nobody sees is not read the same way everywhere.
    const allowed = visible === word ? own : () => false;
    // As typed too: "com²" ends an address, "com2" does not.
    return otherAddress(plain(visible), allowed) ?? otherAddress(visible, allowed) ?? [];
  });
}

/** In one word, as typed or as an app reads it. */
const hasAddress = (word: string) => FIRST_ADDRESS.test(plain(word)) || FIRST_ADDRESS.test(word);

/** `word` with a space in every address, and for every "@". */
function withSpaces(word: string): string {
  let out = word.replaceAll("@", " ");
  for (let i = 0; i < 3 && FIRST_ADDRESS.test(out); i++) {
    out = out.replace(ALL_ADDRESSES, (address: string, ...rest) => {
      const { scheme, name } = rest.at(-1) as Record<string, string | undefined>;
      if (scheme) return scheme.replace(":", ": ");
      return name ? name.replace(BEFORE_ENDING, ". ") : address.replace(/\.(?=\d+$)/, ". ");
    });
  }
  return out;
}

/**
 * A text from somebody else, written so that no app makes a link of a part of it: a space after
 * the full stop or colon that makes an address ("S.M.Karim" → "S.M. Karim"), and instead of an "@"
 * beside one. All words stay, and a word without an address stays exactly as it is.
 */
export function unlinked(text: string): string {
  return text.replace(/(?:\S|\uFEFF)+/g, (word) => {
    const visible = word.replace(/[\uE000\uE001]/g, "").replace(INVISIBLE, "");
    if (!hasAddress(visible)) return word;
    // Only the signs of an address in their plain form: "½" stays "½".
    const signs = visible.replace(/\P{ASCII}/gu, (c) => (/[.:/\\@]/.test(plain(c)) ? plain(c) : c));
    const spaced = withSpaces(signs);
    if (!hasAddress(spaced)) return spaced;
    const out = withSpaces(plain(visible));
    return hasAddress(out) ? out.replace(/[.:/\\@]+/g, " ") : out;
  });
}

export type OtherAddress = {
  event: NotificationEvent;
  channel: NotificationChannel;
  address: string;
};

/**
 * The addresses in `next` that are not the shop's own. With `saved`, only those its same text does
 * not have: one that is saved already stays usable, and the words around it can be changed.
 */
export function otherAddressesIn(
  next: NotificationsSettings | null | undefined,
  hosts: readonly string[],
  saved?: NotificationsSettings | null,
): OtherAddress[] {
  const out: OtherAddress[] = [];
  for (const event of NOTIFICATION_EVENTS) {
    for (const channel of NOTIFICATION_CHANNELS) {
      const texts = (from: NotificationsSettings | null | undefined) => {
        const row = from?.templates?.[event]?.[channel] as Partial<EmailChannel> | undefined;
        return [row?.subject?.en, row?.subject?.bn, row?.body?.en, row?.body?.bn];
      };
      const before = texts(saved);
      texts(next).forEach((text, i) => {
        if (!text || text === before[i]) return;
        const known = otherAddresses(before[i] ?? "", hosts);
        for (const address of otherAddresses(text, hosts)) {
          if (!known.includes(address)) out.push({ event, channel, address });
        }
      });
    }
  }
  return out;
}

export function emptyNotifications(): NotificationsSettings {
  return { templates: {} };
}

/** Plain text with variables filled. Unknown names become empty (save already refused them). */
export function fillTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(PLACEHOLDER, (_, name: string) => vars[name] ?? "");
}

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Variables that hold a link. In HTML they become `<a href>`, https only. */
export const URL_VARIABLES: readonly string[] = [
  "reset_url",
  "invite_url",
  "product_url",
  "tracking_url",
  "review_url",
];

/** An https URL as an escaped link; anything else (http, javascript:, junk) as escaped text. */
function linkHtml(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return escapeHtml(value);
  }
  if (url.protocol !== "https:") return escapeHtml(value);
  return `<a href="${escapeHtml(url.href)}">${escapeHtml(value)}</a>`;
}

/**
 * The template as HTML. The text and every variable are escaped, then line breaks become `<br>`.
 * URL variables become links when they are https.
 */
export function renderHtmlTemplate(template: string, vars: Record<string, string>): string {
  const html = template
    .split(/(\{[a-z_]+\})/g)
    .map((part) => {
      const match = /^\{([a-z_]+)\}$/.exec(part);
      if (!match) return escapeHtml(part);
      const value = vars[match[1]!] ?? "";
      return URL_VARIABLES.includes(match[1]!) && value ? linkHtml(value) : escapeHtml(value);
    })
    .join("")
    .replace(/\r\n|\r|\n/g, "<br>");
  return `<p>${html}</p>`;
}

export type BuiltinEmail = { subject: string; html: string; text: string };

/**
 * Emails that are not about the customer's own order or account (a review request is
 * promotional): off until staff switch them on. Every other email is on until switched off.
 */
export const EMAIL_OFF_BY_DEFAULT: readonly NotificationEvent[] = ["review_request"];

/** True when this event's email is not sent: switched off, or never switched on. */
export function emailOff(
  saved: NotificationsSettings | null | undefined,
  event: NotificationEvent,
): boolean {
  const channel = saved?.templates?.[event]?.email;
  return channel ? !channel.enabled : EMAIL_OFF_BY_DEFAULT.includes(event);
}

/** When the review request email was switched on; null while it is off or the time is unknown. */
export function reviewRequestSince(saved: NotificationsSettings | null | undefined): Date | null {
  if (emailOff(saved, "review_request") || !saved?.review_request_since) return null;
  const since = new Date(saved.review_request_since);
  return Number.isNaN(since.getTime()) ? null : since;
}

/**
 * `review_request_since` for a value being saved: kept while the email stays on, `now` when it
 * goes from off to on, absent while it is off. Whatever the request sent is ignored.
 */
export function nextReviewRequestSince(
  previous: NotificationsSettings | null | undefined,
  next: NotificationsSettings,
  now = new Date(),
): string | undefined {
  if (emailOff(next, "review_request")) return undefined;
  return (reviewRequestSince(previous) ?? now).toISOString();
}

/**
 * What to send for email. No saved channel, or an enabled channel with a blank subject and body
 * in this language: the built-in message, unchanged. Off (`emailOff`): send nothing.
 */
export function resolveEmail(
  saved: NotificationsSettings | null | undefined,
  event: NotificationEvent,
  locale: Locale,
  vars: Record<string, string>,
  builtin: BuiltinEmail,
): BuiltinEmail | null {
  if (emailOff(saved, event)) return null;
  const channel = saved?.templates?.[event]?.email;
  if (!channel) return builtin;
  const subjectTpl = channel.subject[locale].trim();
  const bodyTpl = channel.body[locale].trim();
  if (!subjectTpl && !bodyTpl) return builtin;
  return {
    subject: subjectTpl ? fillTemplate(subjectTpl, vars) : builtin.subject,
    text: bodyTpl ? fillTemplate(bodyTpl, vars) : builtin.text,
    html: bodyTpl ? renderHtmlTemplate(bodyTpl, vars) : builtin.html,
  };
}

/** `"builtin"` sends today's message, `"skip"` sends nothing, `"custom"` fills the template. */
export function emailOverrideNeeded(
  saved: NotificationsSettings | null | undefined,
  event: NotificationEvent,
  locale: Locale,
): "builtin" | "skip" | "custom" {
  if (emailOff(saved, event)) return "skip";
  const channel = saved?.templates?.[event]?.email;
  if (!channel) return "builtin";
  if (!channel.subject[locale].trim() && !channel.body[locale].trim()) return "builtin";
  return "custom";
}

/** True when this SMS or push channel is on and its body for this language is not blank. */
export function textChannelActive(
  saved: NotificationsSettings | null | undefined,
  event: NotificationEvent,
  channel: "sms" | "push",
  locale: Locale,
): boolean {
  const row = saved?.templates?.[event]?.[channel];
  return !!row?.enabled && row.body[locale].trim().length > 0;
}

/** SMS or push text, or null when the channel is off or the body for this language is blank. */
export function resolveTextChannel(
  saved: NotificationsSettings | null | undefined,
  event: NotificationEvent,
  channel: "sms" | "push",
  locale: Locale,
  vars: Record<string, string>,
): string | null {
  const row = saved?.templates?.[event]?.[channel];
  if (!row?.enabled) return null;
  const body = row.body[locale].trim();
  if (!body) return null;
  return fillTemplate(body, vars);
}

// GSM 03.38. Basic characters are one septet. The extension set (braces, euro, …) is two: ESC
// plus the character, and the pair is never split across two parts of a joined message.
// Anything else, including বাংলা and ৳, switches the whole message to UCS-2.
const GSM7_BASIC = new Set(
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà",
);
const GSM7_EXT = new Set("^{}\\[~]|€\f");

export type SmsSegments = {
  encoding: "gsm7" | "ucs2";
  /** Septets for GSM-7 (extension characters count as two), UTF-16 code units for UCS-2. */
  length: number;
  segments: number;
  /** Characters per segment: 160/153 (GSM-7) or 70/67 (UCS-2). 160 or 70 when there is no text. */
  limit: number;
  concatenated: boolean;
};

/** `units` is the cost of each character: septets (1 or 2) or UTF-16 code units. */
function pack(
  encoding: "gsm7" | "ucs2",
  units: number[],
  single: number,
  multi: number,
): SmsSegments {
  const length = units.reduce((sum, n) => sum + n, 0);
  if (length === 0) return { encoding, length, segments: 0, limit: single, concatenated: false };
  if (length <= single) {
    return { encoding, length, segments: 1, limit: single, concatenated: false };
  }
  // A character never straddles two parts, so fill each part greedily.
  let segments = 1;
  let used = 0;
  for (const n of units) {
    if (used + n > multi) {
      segments += 1;
      used = 0;
    }
    used += n;
  }
  return { encoding, length, segments, limit: multi, concatenated: true };
}

/**
 * SMS segments. One GSM-7 message holds 160 septets, a joined one 153. Bangla (and ৳, and any
 * character outside GSM-7) is UCS-2: 70, or 67 when the message is split.
 */
export function smsSegments(text: string): SmsSegments {
  const septets: number[] = [];
  for (const ch of text) {
    if (GSM7_BASIC.has(ch)) septets.push(1);
    else if (GSM7_EXT.has(ch)) septets.push(2);
    else
      return pack(
        "ucs2",
        Array.from(text, (c) => c.length),
        70,
        67,
      );
  }
  return pack("gsm7", septets, 160, 153);
}

type Sample = Record<string, TextPair>;

const SHIPPED_SAMPLE: Sample = {
  customer_name: { en: "Karim Ahmed", bn: "করিম আহমেদ" },
  order_no: { en: "1042", bn: "1042" },
  total: { en: "৳12,500", bn: "৳12,500" },
  store_name: { en: "The Shop", bn: "দোকান" },
  tracking_url: { en: "https://example.com/track/1042", bn: "https://example.com/track/1042" },
  courier: { en: "Pathao", bn: "Pathao" },
  tracking_number: { en: "PA123456", bn: "PA123456" },
};

/** Sample values for the admin preview. Latin digits and ৳ on both languages. No real customer. */
export const SAMPLE_VARS: Record<NotificationEvent, Sample> = {
  order_placed: {
    customer_name: { en: "Karim Ahmed", bn: "করিম আহমেদ" },
    order_no: { en: "1042", bn: "1042" },
    total: { en: "৳12,500", bn: "৳12,500" },
    store_name: { en: "The Shop", bn: "দোকান" },
  },
  order_edited: {
    customer_name: { en: "Karim Ahmed", bn: "করিম আহমেদ" },
    order_no: { en: "1042", bn: "1042" },
    total: { en: "৳12,500", bn: "৳12,500" },
    store_name: { en: "The Shop", bn: "দোকান" },
  },
  order_shipped: SHIPPED_SAMPLE,
  order_out_for_delivery: SHIPPED_SAMPLE,
  order_delivered: {
    customer_name: { en: "Karim Ahmed", bn: "করিম আহমেদ" },
    order_no: { en: "1042", bn: "1042" },
    total: { en: "৳12,500", bn: "৳12,500" },
    store_name: { en: "The Shop", bn: "দোকান" },
  },
  order_delivery_failed: SHIPPED_SAMPLE,
  order_cancelled: {
    customer_name: { en: "Karim Ahmed", bn: "করিম আহমেদ" },
    order_no: { en: "1042", bn: "1042" },
    total: { en: "৳12,500", bn: "৳12,500" },
    store_name: { en: "The Shop", bn: "দোকান" },
  },
  order_ready_for_pickup: {
    customer_name: { en: "Karim Ahmed", bn: "করিম আহমেদ" },
    order_no: { en: "1042", bn: "1042" },
    total: { en: "৳12,500", bn: "৳12,500" },
    store_name: { en: "The Shop", bn: "দোকান" },
  },
  back_in_stock: {
    customer_name: { en: "Karim Ahmed", bn: "করিম আহমেদ" },
    product_name: { en: "Dome Camera 2MP", bn: "ডোম ক্যামেরা 2MP" },
    product_url: { en: "https://example.com/dome-camera", bn: "https://example.com/dome-camera" },
    price: { en: "৳4,500", bn: "৳4,500" },
    store_name: { en: "The Shop", bn: "দোকান" },
  },
  price_drop: {
    customer_name: { en: "Karim Ahmed", bn: "করিম আহমেদ" },
    product_name: { en: "Dome Camera 2MP", bn: "ডোম ক্যামেরা 2MP" },
    product_url: { en: "https://example.com/dome-camera", bn: "https://example.com/dome-camera" },
    price: { en: "৳4,500", bn: "৳4,500" },
    alert_price: { en: "৳5,000", bn: "৳5,000" },
    store_name: { en: "The Shop", bn: "দোকান" },
  },
  password_reset: {
    customer_name: { en: "Karim Ahmed", bn: "করিম আহমেদ" },
    reset_url: {
      en: "https://example.com/account/reset-password",
      bn: "https://example.com/account/reset-password",
    },
    store_name: { en: "The Shop", bn: "দোকান" },
    ttl_minutes: { en: "30", bn: "30" },
  },
  staff_password_reset: {
    reset_url: {
      en: "https://example.com/app/reset-password",
      bn: "https://example.com/app/reset-password",
    },
    store_name: { en: "The Shop", bn: "দোকান" },
    ttl_minutes: { en: "15", bn: "15" },
  },
  staff_invite: {
    invite_url: { en: "https://example.com/app/invite", bn: "https://example.com/app/invite" },
    role: { en: "Manager", bn: "ম্যানেজার" },
    store_name: { en: "The Shop", bn: "দোকান" },
    expires_at: { en: "20 December, 18:00", bn: "20 December, 18:00" },
  },
  review_request: {
    customer_name: { en: "Karim Ahmed", bn: "করিম আহমেদ" },
    order_no: { en: "1042", bn: "1042" },
    product_name: { en: "Dome Camera 2MP", bn: "ডোম ক্যামেরা 2MP" },
    review_url: {
      en: "https://example.com/dome-camera#product-specs",
      bn: "https://example.com/dome-camera#product-specs",
    },
    store_name: { en: "The Shop", bn: "দোকান" },
  },
};

export function sampleVars(event: NotificationEvent, locale: Locale): Record<string, string> {
  return Object.fromEntries(
    Object.entries(SAMPLE_VARS[event]).map(([key, pair]) => [key, pair[locale]]),
  );
}

export type Preview = {
  subject: string;
  text: string;
  html: string;
  segments: SmsSegments | null;
};

/** Live preview for one channel and language, filled with the sample values. */
export function previewNotification(
  saved: NotificationsSettings,
  event: NotificationEvent,
  channel: NotificationChannel,
  locale: Locale,
): Preview {
  const vars = sampleVars(event, locale);
  if (channel === "email") {
    const row = saved.templates[event]?.email;
    const subjectTpl = row?.subject[locale] ?? "";
    const bodyTpl = row?.body[locale] ?? "";
    return {
      subject: fillTemplate(subjectTpl, vars),
      text: fillTemplate(bodyTpl, vars),
      html: bodyTpl.trim() ? renderHtmlTemplate(bodyTpl, vars) : "",
      segments: null,
    };
  }
  const bodyTpl = saved.templates[event]?.[channel]?.body[locale] ?? "";
  const text = fillTemplate(bodyTpl, vars);
  return { subject: "", text, html: "", segments: smsSegments(text) };
}
