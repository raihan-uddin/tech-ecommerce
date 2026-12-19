import { normalizeBdMobile } from "@technova/ui";

// Contact page form (#248). The body matches the backend's strict validator for
// POST /store/contact: unknown keys are rejected there, so nothing else is sent. The same limits
// are on the inputs (maxLength), so most mistakes never leave the browser.

export type ContactError =
  "required" | "email" | "phone" | "reach" | "short" | "fileSize" | "fileType";

export type ContactTopic = "order" | "product" | "warranty" | "other";

export interface ContactBody {
  name: string;
  phone?: string;
  email?: string;
  topic?: ContactTopic;
  order_number?: string;
  message: string;
  locale: "en" | "bn";
}

/** One attachment on the contact form. The backend checks the bytes again. */
export const MAX_CONTACT_ATTACHMENT_BYTES = 5 * 1024 * 1024;

export const CONTACT_LIMITS = { name: 120, email: 254, order: 40, message: 2000 } as const;
const MIN_MESSAGE = 5;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const text = (form: FormData, key: string, max: number) => {
  const v = form.get(key);
  return typeof v === "string" ? v.trim().slice(0, max) : "";
};

const TOPICS = new Set<ContactTopic>(["order", "product", "warranty", "other"]);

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
  const topicRaw = text(form, "topic", 40);
  const topic = TOPICS.has(topicRaw as ContactTopic) ? (topicRaw as ContactTopic) : undefined;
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
      ...(topic ? { topic } : {}),
      ...(order ? { order_number: order } : {}),
      message,
      locale: text(form, "locale", 2) === "bn" ? "bn" : "en",
    },
  };
}
