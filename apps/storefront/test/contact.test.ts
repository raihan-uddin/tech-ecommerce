import { describe, expect, it } from "vitest";
import { CONTACT_LIMITS, parseContactForm } from "../src/lib/contact.ts";

// Contact page form (#248): what the server action sends to POST /store/contact.

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const valid = { name: " Rahim ", phone: "+880 1712-345678", message: "Do you stock 4MP domes?" };

describe("parseContactForm", () => {
  it("trims, normalises the mobile number and sends only the contract's keys", () => {
    expect(parseContactForm(form({ ...valid, locale: "bn", website: "" }))).toEqual({
      ok: true,
      body: {
        name: "Rahim",
        phone: "01712345678",
        message: "Do you stock 4MP domes?",
        locale: "bn",
      },
    });
  });

  it("needs a name and a message", () => {
    expect(parseContactForm(form({ phone: "01712345678" }))).toEqual({
      ok: false,
      errors: { name: "required", message: "required" },
    });
    expect(parseContactForm(form({ ...valid, message: "hi" }))).toMatchObject({
      errors: { message: "short" },
    });
  });

  it("needs a mobile number or an email to reply to", () => {
    const noPhone = { name: valid.name, message: valid.message };
    expect(parseContactForm(form(noPhone))).toMatchObject({ errors: { phone: "reach" } });
    expect(parseContactForm(form({ ...noPhone, email: "a@b.co" }))).toMatchObject({ ok: true });
    expect(parseContactForm(form({ ...noPhone, email: "nope" }))).toMatchObject({
      errors: { email: "email" },
    });
    expect(parseContactForm(form({ ...valid, phone: "12345" }))).toMatchObject({
      errors: { phone: "phone" },
    });
  });

  it("cuts every field at the backend's cap", () => {
    const res = parseContactForm(
      form({
        ...valid,
        message: "x".repeat(5000),
        name: "n".repeat(500),
        order_number: "9".repeat(99),
      }),
    );
    expect(res.ok && res.body.message.length).toBe(CONTACT_LIMITS.message);
    expect(res.ok && res.body.name.length).toBe(CONTACT_LIMITS.name);
    expect(res.ok && res.body.order_number?.length).toBe(CONTACT_LIMITS.order);
  });

  describe("topic", () => {
    const message = (fields: Record<string, string>) => {
      const res = parseContactForm(form({ ...valid, ...fields }));
      return res.ok ? res.body.message : undefined;
    };

    it("is the first line of the message; `topic` itself is not sent", () => {
      const res = parseContactForm(form({ ...valid, topic: " Warranty " }));
      expect(res.ok && res.body).toEqual({
        name: "Rahim",
        phone: "01712345678",
        message: "Warranty\nDo you stock 4MP domes?",
        locale: "en",
      });
    });

    it("no topic: the message as written", () => {
      expect(message({})).toBe(valid.message);
      expect(message({ topic: "  " })).toBe(valid.message);
    });

    it("at the limit the topic is cut or left out, never the message", () => {
      const full = "x".repeat(CONTACT_LIMITS.message);
      expect(message({ topic: "Warranty", message: full })).toBe(full);
      // One character short of the cap: the line break alone would fill it.
      const almost = "x".repeat(CONTACT_LIMITS.message - 1);
      expect(message({ topic: "Warranty", message: almost })).toBe(almost);
      // Room for four characters of topic and the line break.
      const some = "x".repeat(CONTACT_LIMITS.message - 5);
      expect(message({ topic: "Warranty", message: some })).toBe(`Warr\n${some}`);
      expect(message({ topic: "Warranty", message: some })).toHaveLength(CONTACT_LIMITS.message);
    });
  });
});
