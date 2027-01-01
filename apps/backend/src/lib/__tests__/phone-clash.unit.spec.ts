import { MedusaError } from "@medusajs/framework/utils";
import { handleErrorWithPhoneClash, isPhoneClash } from "../phone-clash";

describe("a mobile number another live account has (issue 2387)", () => {
  const clash = (text: string) => new MedusaError(MedusaError.Types.INVALID_DATA, text);

  it("knows the index's refusal in Medusa's words, and nothing else", () => {
    expect(isPhoneClash(clash("Customer with phone: 01712345678, already exists."))).toBe(true);
    expect(isPhoneClash(clash("Customer with phone: +44 20 7946 0000, already exists."))).toBe(
      true,
    );
    for (const other of [
      clash("Customer with email: a@example.test, has_account: true, already exists."),
      clash("Customer address with phone: 01712345678, already exists."),
      new MedusaError(
        MedusaError.Types.CONFLICT,
        "Customer with phone: 01712345678, already exists.",
      ),
      new Error("Customer with phone: 01712345678, already exists."),
      null,
    ]) {
      expect(isPhoneClash(other)).toBe(false);
    }
  });

  it("answers 409 phone_taken without the number", async () => {
    const out: { status?: number; body?: unknown } = {};
    const res = {
      status: (s: number) => ((out.status = s), res),
      json: (b: unknown) => ((out.body = b), res),
    };
    const info = jest.fn();
    const req = {
      method: "POST",
      originalUrl: "/store/customers/me",
      url: "/store/customers/me",
      scope: { resolve: () => ({ info, error: info }) },
    };
    handleErrorWithPhoneClash(
      clash("Customer with phone: 01712345678, already exists.") as never,
      req as never,
      res as never,
      jest.fn(),
    );
    await new Promise((r) => setImmediate(r));
    expect(out).toEqual({
      status: 409,
      body: {
        type: "conflict",
        code: "phone_taken",
        message: "This mobile number is already registered.",
      },
    });
    expect(JSON.stringify(info.mock.calls)).not.toContain("345678");
  });
});
