import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { normaliseCustomerPhoneBody, phoneSearchTerm } from "../customer-phone";

describe("phoneSearchTerm (#333)", () => {
  it.each([
    ["01712345678", "01712345678"],
    ["+8801712345678", "01712345678"],
    ["8801712345678", "01712345678"],
    ["01712-345678", "01712345678"],
    ["1712345678", "01712345678"],
    ["+88017", "017"],
    ["880 1712", "01712"],
    ["০১৭১২৩৪৫৬৭৮", "01712345678"],
  ])("%s → %s", (q, expected) => {
    expect(phoneSearchTerm(q)).toBe(expected);
  });

  it.each([
    "Amina",
    "amina@example.test",
    "0171",
    "12",
    "+44 20 7946 0000",
    "",
    // Order numbers
    "8801",
    "8805",
    "88050",
    "880123",
  ])("leaves %j alone", (q) => {
    expect(phoneSearchTerm(q)).toBe(q);
  });
});

describe("normaliseCustomerPhoneBody", () => {
  const run = (phone: unknown) => {
    const req = { body: { phone }, validatedBody: { phone } } as unknown as MedusaRequest;
    const next = jest.fn();
    normaliseCustomerPhoneBody(req, {} as MedusaResponse, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect((req.validatedBody as { phone: unknown }).phone).toBe(
      (req.body as { phone: unknown }).phone,
    );
    return (req.body as { phone: unknown }).phone;
  };

  it("saves a Bangladesh mobile in the stored form and keeps other numbers as typed", () => {
    expect(run("+880 1712-345678")).toBe("01712345678");
    expect(run(" +44 20 7946 0000 ")).toBe("+44 20 7946 0000");
    expect(run(null)).toBeNull();
  });

  // Issue 1614: "" would match rows whose phone an erase blanked to "".
  it.each(["", " ", " \t "])("saves an empty or whitespace-only phone %j as no phone", (phone) => {
    expect(run(phone)).toBeNull();
  });
});
