import { installationText } from "../order-installation";

it("installationText: what staff do about a package's installation (issue 2106)", () => {
  const text = (price: "phone" | "survey" | "paid_there", amount: number | null = null) =>
    installationText({ label: { en: "", bn: "" }, price, amount }).en;
  expect(text("phone")).toBe("Confirm the price with the customer by phone");
  expect(text("survey")).toBe("Give the customer the price after a site survey");
  expect(text("paid_there", 2600)).toBe("The customer pays at the installation: ৳2,600");
  expect(text("paid_there")).toBe("The customer pays at the installation");
});
