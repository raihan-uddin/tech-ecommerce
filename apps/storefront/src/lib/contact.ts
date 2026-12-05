import { normalizeBdMobile } from "@technova/ui";

// Contact page form (#248). The body matches the backend's strict validator for
// POST /store/contact: unknown keys are rejected there, so nothing else is sent. The same limits
// are on the inputs (maxLength), so most mistakes never leave the browser.

export type ContactError = "required" | "email" | "phone" | "reach" | "short";

export interface ContactBody {
  name: string;
  phone?: string;
  email?: string;
  order_number?: string;
  message: string;
  locale: "en" | "bn";
}

export const CONTACT_LIMITS = { name: 120, email: 254, order: 40, message: 2000 } as const;
const MIN_MESSAGE = 5;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const text = (form: FormData, key: string, max: number) => {
  const v = form.get(key);
  return typeof v === "string" ? v.trim().slice(0, max) : "";
};

/**
 * The topic as the first line of the message. The backend has one `message` field, so when the
 * two do not fit its cap the topic is cut (or left out), never the customer's message.
 */
function withTopic(topic: string, message: string): string {
  const room = CONTACT_LIMITS.message - message.length - 1;
  const line = room > 0 ? topic.slice(0, room).trim() : "";
  return line ? `${line}\n${message}` : message;
}

export type ParsedContact =
  { ok: true; body: ContactBody } | { ok: false; errors: Record<string, ContactError> };

/** Name and message required; a mobile number or an email so we can reply. */
export function parseContactForm(form: FormData): ParsedContact {
  const errors: Record<string, ContactError> = {};
  const name = text(form, "name", CONTACT_LIMITS.name);
  const email = text(form, "email", CONTACT_LIMITS.email);
  const rawPhone = text(form, "phone", 40);
  const phone = rawPhone ? normalizeBdMobile(rawPhone) : null;
  const order = text(form, "order_number", CONTACT_LIMITS.order);
  const topic = text(form, "topic", 80);
  const message = text(form, "message", CONTACT_LIMITS.message);
  if (!name) errors.name = "required";
  if (email && !EMAIL.test(email)) errors.email = "email";
  if (rawPhone && !phone) errors.phone = "phone";
  if (!rawPhone && !email) errors.phone = "reach";
  if (!message) errors.message = "required";
  else if (message.length < MIN_MESSAGE) errors.message = "short";
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    body: {
      name,
      ...(phone ? { phone } : {}),
      ...(email ? { email } : {}),
      ...(order ? { order_number: order } : {}),
      message: withTopic(topic, message),
      locale: text(form, "locale", 2) === "bn" ? "bn" : "en",
    },
  };
}
