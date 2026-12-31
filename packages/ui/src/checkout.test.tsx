import { describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import { normalizeBdMobile, isValidBdMobile, toLatinDigits } from "./phone.ts";
import { BD_DIVISIONS, districtsOf } from "./data/bd-geo.ts";
import {
  PaymentFailedCard,
  PaymentMethodGroup,
  PhoneInput,
  filterPhoneChars,
  limitPhoneDigits,
  RadioCardGroup,
  OrderSummary,
} from "./checkout.tsx";
import { AddressFields } from "./AddressFields.tsx";
import { axeViolations } from "../test/axe.ts";

describe("BD mobile numbers", () => {
  it.each([
    ["01712345678", "01712345678"],
    ["0171-234 5678", "01712345678"],
    ["+8801712345678", "01712345678"],
    ["8801712345678", "01712345678"],
    ["008801712345678", "01712345678"],
    ["1712345678", "01712345678"],
    ["০১৭১২৩৪৫৬৭৮", "01712345678"],
    ["01312345678", "01312345678"],
    ["017\u200B1234\u200C5678\u200D", "01712345678"],
  ])("%s -> %s", (input, out) => expect(normalizeBdMobile(input)).toBe(out));
  it.each(["0171234567", "017123456789", "01212345678", "02712345678", "abc", ""])(
    "rejects %s",
    (input) => expect(isValidBdMobile(input)).toBe(false),
  );
  it("converts Bangla digits", () => expect(toLatinDigits("৳১,১৮,৫০০")).toBe("৳1,18,500"));
});

describe("BD divisions and districts", () => {
  it("has 8 divisions and 64 unique districts with EN and বাংলা names", () => {
    expect(BD_DIVISIONS).toHaveLength(8);
    const all = BD_DIVISIONS.flatMap((d) => d.districts);
    expect(all).toHaveLength(64);
    expect(new Set(all.map((d) => d.id)).size).toBe(64);
    for (const p of [...BD_DIVISIONS, ...all]) {
      expect(p.en).toMatch(/^[A-Z][A-Za-z' ]+$/);
      expect(p.bn).toMatch(/^(?:[\u0980-\u09FF ]|\u200C|\u200D)+$/);
      expect(p.bn).toBe(p.bn.normalize("NFC"));
    }
    // Official spellings (district portals), not the common variants \u09AE\u09C1\u09A8\u09CD\u09B8\u09BF\u0997\u099E\u09CD\u099C / \u09A8\u09C7\u09A4\u09CD\u09B0\u0995\u09CB\u09A8\u09BE.
    const bn = (id: string) => all.find((d) => d.id === id)?.bn;
    expect(bn("munshiganj")).toBe("\u09AE\u09C1\u09A8\u09CD\u09B8\u09C0\u0997\u099E\u09CD\u099C");
    expect(bn("netrokona")).toBe("\u09A8\u09C7\u09A4\u09CD\u09B0\u0995\u09CB\u09A3\u09BE");
    expect(districtsOf("dhaka").map((d) => d.id)).toContain("gazipur");
    expect(districtsOf("nowhere")).toEqual([]);
  });
});

describe("PhoneInput", () => {
  it("is a labelled tel field with numeric keypad and national autofill", async () => {
    const { container } = render(
      <PhoneInput label="Mobile number" error="Please enter a valid 11-digit mobile number" />,
    );
    const input = screen.getByLabelText("Mobile number");
    expect(input).toHaveAttribute("type", "tel");
    expect(input).toHaveAttribute("inputmode", "tel");
    expect(input).toHaveAttribute("maxlength", "20");
    expect(input).toHaveAttribute("autocomplete", "tel-national");
    expect(input).toHaveAttribute("placeholder", "01XXXXXXXXX");
    expect(screen.getByRole("alert")).toHaveTextContent("11-digit");
    expect(await axeViolations(container)).toEqual([]);
  });
});

describe("PhoneInput typing and blur (issue 1283)", () => {
  const invalid = "Please enter a valid 11-digit mobile number";
  const setup = () => {
    const user = userEvent.setup();
    render(
      <>
        <PhoneInput
          label="Mobile number"
          name="phone"
          invalidMessage={invalid}
          helper="11 digits"
        />
        <button type="button">next</button>
      </>,
    );
    return { user, input: screen.getByLabelText("Mobile number") as HTMLInputElement };
  };

  it("drops letters as typed and keeps digits, Bangla digits, +, spaces and dashes", async () => {
    const { user, input } = setup();
    await user.type(input, "sss");
    expect(input.value).toBe("");
    await user.type(input, "+880 17a1-2b");
    expect(input.value).toBe("+880 171-2");
    expect(filterPhoneChars("০১৭x১২")).toBe("০১৭১২");
  });

  it("filters a paste the same way", async () => {
    const { user, input } = setup();
    input.focus();
    await user.paste("call 01712-345678 now");
    expect(input.value).toBe(" 01712-345678 ");
  });

  it("normalises +880 and Bangla digits on blur", async () => {
    const { user, input } = setup();
    await user.type(input, "+880 1712-345678");
    await user.click(screen.getByRole("button"));
    expect(input.value).toBe("01712345678");
    expect(input).not.toHaveAttribute("aria-invalid");
    await user.clear(input);
    await user.type(input, "০১৭১২৩৪৫৬৭৮");
    await user.click(screen.getByRole("button"));
    expect(input.value).toBe("01712345678");
  });

  it("shows the message for a 10-digit number on blur and clears it once valid", async () => {
    const { user, input } = setup();
    await user.type(input, "0160000000");
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(screen.getByRole("button"));
    expect(screen.getByRole("alert")).toHaveTextContent(invalid);
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input.getAttribute("aria-describedby")).toContain(screen.getByRole("alert").id);
    await user.type(input, "1");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(input).not.toHaveAttribute("aria-invalid");
  });

  it("stops at a BD number's digits: 11, or 13 with +880 (issue 1311)", async () => {
    const { user, input } = setup();
    await user.type(input, "01712345678999999999");
    expect(input.value).toBe("01712345678");
    await user.clear(input);
    await user.type(input, "+880 1712-345678 99");
    expect(input.value).toBe("+880 1712-345678 ");
    expect(limitPhoneDigits("০১৭১২৩৪৫৬৭৮৯")).toBe("০১৭১২৩৪৫৬৭৮");
    expect(limitPhoneDigits("00880 1712345678 1")).toBe("00880 1712345678 ");
  });

  it("keeps every number normalizeBdMobile accepts, a 0 after the country code too", () => {
    for (const ok of [
      "+880 01712345678",
      "+880 (0)1712-345678",
      "0088001712345678",
      "+8801712345678",
      "+880 1712-345678",
      "01712345678",
      "00880 1712345678",
    ]) {
      expect(limitPhoneDigits(ok)).toBe(ok);
      expect(normalizeBdMobile(limitPhoneDigits(ok))).toBe("01712345678");
    }
    expect(limitPhoneDigits("+880 017123456789")).toBe("+880 01712345678");
    expect(limitPhoneDigits("00880017123456789")).toBe("0088001712345678");
  });

  it("drops the message as soon as the field is emptied (issue 1311)", async () => {
    const { user, input } = setup();
    await user.type(input, "0171234");
    await user.click(screen.getByRole("button"));
    expect(screen.getByRole("alert")).toHaveTextContent(invalid);
    await user.clear(input);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says nothing on blur when empty", async () => {
    const { user, input } = setup();
    input.focus();
    await user.click(screen.getByRole("button"));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("RadioCardGroup panel", () => {
  it("renders an option's panel under its card, outside the label", () => {
    render(
      <RadioCardGroup
        legend="Delivery"
        name="method"
        options={[
          { value: "delivery", title: "Home delivery", panel: <input aria-label="Line" /> },
          { value: "pickup", title: "Store pickup" },
        ]}
      />,
    );
    expect(screen.getByLabelText("Line").closest("label")).toBeNull();
    expect(screen.getByLabelText(/Home delivery/)).toHaveAttribute("value", "delivery");
  });
});

const labels = {
  division: "Division",
  district: "District",
  area: "Upazila / Thana",
  line: "Full address",
  choose: "Select",
  areaUse: (t: string) => `Use “${t}” as my area`,
  areaResults: (n: number) => `${n} areas found`,
  areaClear: "Clear upazila / thana",
};

describe("AddressFields", () => {
  it("cascades division -> district -> area and clears children on change", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    const { container } = render(
      <AddressFields
        locale="en"
        labels={labels}
        onChange={onChange}
        areas={(d) => (d === "dhaka" ? [{ value: "mirpur", label: "Mirpur" }] : undefined)}
      />,
    );
    expect(screen.getByLabelText(/Division/)).toHaveAttribute("autocomplete", "address-level1");
    const district = screen.getByLabelText(/District/);
    expect(district).toHaveAttribute("autocomplete", "address-level2");
    expect(district).toBeDisabled();
    await user.selectOptions(screen.getByLabelText(/Division/), "dhaka");
    expect(district).toBeEnabled();
    await user.selectOptions(district, "dhaka");
    await user.click(screen.getByRole("combobox", { name: /Upazila/ }));
    await user.click(screen.getByRole("option", { name: "Mirpur" }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ area: "mirpur" }));
    await user.selectOptions(screen.getByLabelText(/Division/), "sylhet");
    expect(onChange).toHaveBeenLastCalledWith({ division: "sylhet", district: "", area: "" });
    // no area list for Sylhet districts -> a plain text field
    await user.selectOptions(district, "sylhet");
    expect(screen.queryByRole("combobox", { name: /Upazila/ })).toBeNull();
    expect(screen.getByLabelText(/Upazila/)).toHaveAttribute("autocomplete", "address-level3");
    expect(await axeViolations(container)).toEqual([]);
  });
  it("keeps the area disabled with a hint until a district is chosen", async () => {
    const user = userEvent.setup();
    render(
      <AddressFields locale="en" labels={{ ...labels, areaHint: "Choose a district first" }} />,
    );
    const area = screen.getByLabelText(/Upazila/);
    expect(area).toBeDisabled();
    expect(area).toHaveAccessibleDescription("Choose a district first");
    await user.selectOptions(screen.getByLabelText(/Division/), "dhaka");
    await user.selectOptions(screen.getByLabelText(/District/), "gazipur");
    expect(screen.getByLabelText(/Upazila/)).toBeEnabled();
    expect(screen.queryByText("Choose a district first")).toBeNull();
  });
  it("district change clears the area", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <AddressFields
        locale="en"
        labels={labels}
        onChange={onChange}
        defaultValue={{ division: "dhaka", district: "gazipur", area: "Tongi", line: "x" }}
        areas={(d) => (d === "gazipur" ? [{ value: "Tongi", label: "Tongi" }] : undefined)}
      />,
    );
    expect(screen.getByRole("combobox", { name: /Upazila/ })).toHaveValue("Tongi");
    await user.selectOptions(screen.getByLabelText(/District/), "dhaka");
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ area: "" }));
    expect(screen.getByLabelText(/Upazila/)).toHaveValue("");
  });
  it("keeps a saved area that is not on the list as typed", () => {
    render(
      <AddressFields
        locale="en"
        labels={labels}
        defaultValue={{ division: "dhaka", district: "gazipur", area: "Board Bazar", line: "x" }}
        areas={() => [{ value: "Tongi", label: "Tongi" }]}
      />,
    );
    const area = screen.getByRole("combobox", { name: /Upazila/ });
    expect(area).toHaveValue("Board Bazar");
    expect(area).toHaveAttribute("name", "address.area");
  });
  it("shows a saved listed area selected, in the page's language", () => {
    const { container } = render(
      <AddressFields
        locale="bn"
        labels={labels}
        defaultValue={{ division: "dhaka", district: "gazipur", area: "Tongi", line: "x" }}
        areas={() => [{ value: "Tongi", label: "টঙ্গী" }]}
      />,
    );
    expect(screen.getByRole("combobox", { name: /Upazila/ })).toHaveValue("টঙ্গী");
    expect(container.querySelector('input[type="hidden"][name="address.area"]')).toHaveValue(
      "Tongi",
    );
  });
  it("shows Bangla place names", () => {
    render(<AddressFields locale="bn" labels={{ ...labels, division: "বিভাগ" }} />);
    expect(screen.getByRole("option", { name: "চট্টগ্রাম" })).toBeInTheDocument();
  });
});

describe("RadioCardGroup and OrderSummary", () => {
  it("is a fieldset of native radios; the whole card selects", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <RadioCardGroup
        legend="Delivery method"
        name="delivery"
        defaultValue="home"
        options={[
          {
            value: "home",
            title: "Home delivery",
            description: "Inside Dhaka 1–2 days",
            meta: "৳60",
          },
          { value: "pickup", title: "Store pickup", meta: "FREE" },
        ]}
      />,
    );
    expect(screen.getByRole("group", { name: "Delivery method" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Home delivery/ })).toBeChecked();
    await user.click(screen.getByText("Store pickup"));
    expect(screen.getByRole("radio", { name: /Store pickup/ })).toBeChecked();
    expect(await axeViolations(container)).toEqual([]);
  });
  it("OrderSummary lists lines with discounts and the total (server-rendered)", () => {
    const html = renderToString(
      <OrderSummary
        title="Your order (4)"
        lines={[
          { label: "Subtotal", amount: 10170 },
          { label: "Coupon", amount: -500 },
          { label: "Delivery", display: "FREE" },
        ]}
        totalLabel="Total payable"
        total={9670}
      />,
    );
    expect(html).toContain("৳10,170");
    expect(html).toContain("− ৳500");
    expect(html).toContain("৳9,670");
    expect(html).toContain("FREE");
  });
});

describe("PaymentMethodGroup", () => {
  function Step() {
    const [value, setValue] = useState("cod");
    const group = { name: "payment", value, onChange: setValue };
    return (
      <fieldset>
        <legend>Payment method</legend>
        <PaymentMethodGroup
          {...group}
          legend="Pay later"
          hint="No online payment needed"
          options={[{ value: "cod", title: "Cash on Delivery", description: "Pay in cash" }]}
        />
        <PaymentMethodGroup
          {...group}
          legend="Mobile wallets"
          options={[
            { value: "bkash", title: "bKash" },
            { value: "nagad", title: "Nagad" },
          ]}
        />
      </fieldset>
    );
  }

  it("groups are named fieldsets sharing one choice; arrow keys cross groups", async () => {
    const user = userEvent.setup();
    const { container } = render(<Step />);
    const later = screen.getByRole("group", { name: /^Pay later/ });
    const wallets = screen.getByRole("group", { name: "Mobile wallets" });
    expect(within(later).getAllByRole("radio")).toHaveLength(1);
    expect(within(wallets).getAllByRole("radio")).toHaveLength(2);
    expect(screen.getByRole("radio", { name: /Cash on Delivery/ })).toBeChecked();

    await user.click(screen.getByText("bKash"));
    expect(screen.getByRole("radio", { name: "bKash" })).toBeChecked();
    expect(screen.getByRole("radio", { name: /Cash on Delivery/ })).not.toBeChecked();

    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("radio", { name: "Nagad" })).toBeChecked();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("radio", { name: /Cash on Delivery/ })).toBeChecked();
    expect(await axeViolations(container)).toEqual([]);
  });

  it("an uploaded gateway logo replaces the theme-colour icon tile; the name stays the label (issue 1115)", async () => {
    const { container } = render(
      <PaymentMethodGroup
        legend="Mobile wallets"
        name="payment"
        value="bkash"
        onChange={() => {}}
        options={[
          {
            value: "bkash",
            title: "bKash",
            icon: <svg data-icon="phone" />,
            logo: { url: "/m/bkash.png", width: 300, height: 100 },
          },
          { value: "cod", title: "Cash on Delivery", icon: <svg data-icon="box" /> },
        ]}
      />,
    );
    const bkash = screen.getByRole("radio", { name: "bKash" }).closest("label")!;
    const img = bkash.querySelector("img")!;
    expect(img.getAttribute("src")).toBe("/m/bkash.png");
    expect(img.getAttribute("alt")).toBe("");
    // The file's own size, so the tile has its width before the logo loads (issue 2267).
    expect(img.getAttribute("width")).toBe("300");
    expect(img.getAttribute("height")).toBe("100");
    expect(bkash.querySelector("[data-icon]")).toBeNull();
    // The logo's tile is the card colour, not the brand fill the icon tile uses.
    expect(img.parentElement!.className).toContain("bg-surface-card");
    expect(img.parentElement!.className).not.toContain("bg-brand-primary");
    const cod = screen.getByRole("radio", { name: "Cash on Delivery" }).closest("label")!;
    expect(cod.querySelector("img")).toBeNull();
    expect(cod.querySelector('[data-icon="box"]')).not.toBeNull();
    expect(await axeViolations(container)).toEqual([]);
  });

  it("a logo that does not load gives way to the icon, and a new address is tried again (issue 2267)", () => {
    const group = (url: string) => (
      <PaymentMethodGroup
        legend="Mobile wallets"
        name="payment"
        value="bkash"
        onChange={() => {}}
        options={[
          {
            value: "bkash",
            title: "bKash",
            icon: <svg data-icon="phone" />,
            logo: { url, width: 300, height: 100 },
          },
        ]}
      />
    );
    const { container, rerender } = render(group("/m/gone.png"));
    fireEvent.error(container.querySelector("img")!);
    expect(container.querySelector("img")).toBeNull();
    const tile = container.querySelector('[data-icon="phone"]')!.parentElement!;
    expect(tile.className).toContain("bg-brand-primary");
    rerender(group("/m/new.png"));
    expect(container.querySelector("img")!.getAttribute("src")).toBe("/m/new.png");
  });

  it("keeps every group name for screen readers where tablets hide it (TT-04)", () => {
    render(<Step />);
    for (const name of ["Pay later", "Mobile wallets"]) {
      expect(screen.getByText(name, { selector: "legend" }).className).toContain(
        "md:max-lg:sr-only",
      );
    }
  });
});

describe("PaymentFailedCard", () => {
  it("is a named region: the title and text are an alert, the actions are not", async () => {
    const { container } = render(
      <main>
        <h1>Checkout</h1>
        <PaymentFailedCard
          title="Payment failed"
          actions={
            <>
              <button type="submit">Retry Payment</button>
              <a href="#step-3">Change Payment Method</a>
            </>
          }
        >
          Your payment of ৳3,260 (bKash) did not go through. Your cart is saved.
        </PaymentFailedCard>
      </main>,
    );
    const card = screen.getByRole("region", { name: "Payment failed" });
    const alert = within(card).getByRole("alert");
    expect(alert).toHaveTextContent("Payment failed");
    expect(alert).toHaveTextContent("Your payment of ৳3,260 (bKash) did not go through.");
    expect(alert).toHaveTextContent("Your cart is saved.");
    expect(within(alert).queryByRole("button")).toBeNull();
    expect(within(card).getByRole("heading", { level: 2, name: "Payment failed" })).toBeVisible();
    expect(within(card).getByRole("button", { name: "Retry Payment" })).toBeVisible();
    expect(within(card).getByRole("link", { name: "Change Payment Method" })).toBeVisible();
    expect(await axeViolations(container)).toEqual([]);
  });
});
