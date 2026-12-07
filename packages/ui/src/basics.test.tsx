import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import { Button, ButtonLink, IconButton } from "./Button.tsx";
import { Input, Select, Checkbox, Radio, Toggle } from "./forms.tsx";
import { QuantityStepper } from "./QuantityStepper.tsx";
import { PhoneInput } from "./checkout.tsx";
import { Badge } from "./Badge.tsx";
import { Logo } from "./Logo.tsx";
import { IconSearch, IconHeart, iconNames } from "./icons/generated.tsx";
import { axeViolations } from "../test/axe.ts";

describe("icons (#45)", () => {
  it("exports every Figma icon and inherits text colour", () => {
    expect(iconNames.length).toBe(71);
    const { container } = render(<IconSearch />);
    const svg = container.querySelector("svg")!;
    expect(svg.getAttribute("stroke")).toBe("currentColor");
    expect(svg).toHaveAttribute("aria-hidden", "true");
  });
  it("is announced when given a title", () => {
    render(<IconHeart title="Wishlist" size={16} />);
    expect(screen.getByRole("img", { name: "Wishlist" })).toHaveAttribute("width", "16");
  });
});

describe("Button (#46)", () => {
  it("renders variants as native buttons with type=button", () => {
    render(<Button variant="accent">Buy now</Button>);
    const b = screen.getByRole("button", { name: "Buy now" });
    expect(b).toHaveAttribute("type", "button");
    expect(b.className).toContain("bg-brand-accent");
  });
  it("loading keeps the label for screen readers, sets aria-busy and blocks clicks", async () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Place order
      </Button>,
    );
    const b = screen.getByRole("button", { name: "Place order" });
    expect(b).toHaveAttribute("aria-busy", "true");
    await userEvent.click(b);
    expect(onClick).not.toHaveBeenCalled();
  });
  it("a loading submit button does not submit the form (Enter or click)", async () => {
    const onSubmit = vi.fn((e: { preventDefault: () => void }) => e.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <input aria-label="Phone" />
        <Button type="submit" loading>
          Place order
        </Button>
      </form>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Place order" }));
    await user.type(screen.getByLabelText("Phone"), "017{Enter}");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Place order" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });
  it("a disabled ButtonLink drops onClick", async () => {
    const onClick = vi.fn();
    render(
      <ButtonLink href="/x" disabled onClick={onClick}>
        Go
      </ButtonLink>,
    );
    await userEvent.click(screen.getByText("Go"));
    expect(onClick).not.toHaveBeenCalled();
  });
  it("disabled link has aria-disabled and no href", () => {
    render(
      <ButtonLink href="/x" disabled>
        See newer model
      </ButtonLink>,
    );
    const a = screen.getByText("See newer model").closest("a")!;
    expect(a).toHaveAttribute("aria-disabled", "true");
    expect(a).not.toHaveAttribute("href");
  });
  it("icon button needs a name", () => {
    render(<IconButton label="Add to wishlist" icon={<IconHeart size={18} />} />);
    expect(screen.getByRole("button", { name: "Add to wishlist" })).toBeInTheDocument();
  });
  it("renders on the server (no client JS needed)", () => {
    expect(renderToString(<Button>Go</Button>)).toContain("Go");
  });
});

describe("form controls (#47)", () => {
  it("Input links label, helper and error; error is announced", async () => {
    const { container } = render(
      <Input
        label="Mobile number"
        prefix="+880"
        helper="11 digits"
        error="Enter a valid 11-digit mobile number"
      />,
    );
    const input = screen.getByLabelText("Mobile number");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("11 digits Enter a valid 11-digit mobile number");
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a valid");
    expect(await axeViolations(container)).toEqual([]);
  });
  it("compact Input: the label keeps the field's name, the box is the 44 px one", () => {
    const ref = { current: null as HTMLInputElement | null };
    render(<Input compact required label="Quantity" ref={ref} />);
    // The visible "*" is aria-hidden, so the accessible name is exactly "Quantity".
    const input = screen.getByRole("textbox", { name: "Quantity" });
    expect(input).toHaveAccessibleName("Quantity");
    expect(input).toBeRequired();
    expect(ref.current).toBe(input);
    const mark = screen.getByText("*", { exact: false, selector: "span" });
    expect(mark).toHaveAttribute("aria-hidden", "true");
    expect(mark.closest("label")).toHaveClass("text-body-sm");
    expect(input.parentElement).toHaveClass("rounded-lg", "px-3");
    expect(input).toHaveClass("py-2.75");
  });
  it("required Input and Select: one hidden mark each, the name is exactly the label", () => {
    const { container } = render(
      <>
        <Input required label="Full name" />
        <Input compact required label="Quantity" />
        <Select required label="District" options={[{ value: "dhaka", label: "Dhaka" }]} />
        <Input label="Email (optional)" />
      </>,
    );
    expect(screen.getByRole("textbox", { name: "Full name" })).toHaveAccessibleName("Full name");
    expect(screen.getByRole("textbox", { name: "Quantity" })).toHaveAccessibleName("Quantity");
    expect(screen.getByRole("combobox", { name: "District" })).toHaveAccessibleName("District");
    // The label's own text stays the label too (the mark sits beside it).
    expect(screen.getByLabelText("Full name")).toBeRequired();
    expect(screen.getByLabelText("District")).toBeRequired();
    // One mark per required field (a compact field does not get a second one), none otherwise,
    // and every mark is hidden from assistive technology.
    const marks = [...container.querySelectorAll("span")].filter((s) =>
      s.textContent.includes("*"),
    );
    expect(marks.map((s) => s.getAttribute("aria-hidden"))).toEqual(["true", "true", "true"]);
    expect(container.textContent.match(/\*/g)).toHaveLength(3);
  });
  it("lg Input (auth, issue 919): the input fills the 52/56 px box; the default box is unchanged", () => {
    render(
      <>
        <Input label="Email" size="lg" />
        <Input label="Phone" />
      </>,
    );
    const lg = screen.getByLabelText("Email");
    expect(lg).toHaveClass("self-stretch");
    expect(lg.parentElement).toHaveClass("max-md:min-h-13", "md:min-h-14", "border-2");
    const md = screen.getByLabelText("Phone");
    expect(md).toHaveClass("min-h-11", "py-3");
    expect(md).not.toHaveClass("self-stretch");
    expect(md.parentElement).toHaveClass("rounded-input", "border", "px-3.5");
  });
  it("PhoneInput dial: +880 is shown but not part of the field's name; no prefix by default", () => {
    const { container } = render(
      <>
        <PhoneInput label="Mobile number" dial />
        <PhoneInput label="Phone" />
      </>,
    );
    const dial = screen.getByRole("textbox", { name: "Mobile number" });
    expect(dial).toHaveAccessibleName("Mobile number");
    expect(dial.parentElement).toHaveTextContent("+880");
    expect(screen.getByRole("textbox", { name: "Phone" }).parentElement).not.toHaveTextContent(
      "+880",
    );
    // Flag only, no chevron: there is no country picker.
    expect(dial.parentElement!.querySelectorAll("svg")).toHaveLength(1);
    expect(container.querySelector("[aria-haspopup]")).toBeNull();
  });
  it("Button xl is additive; the default size is unchanged", () => {
    render(
      <>
        <Button size="xl">Sign in</Button>
        <Button>Go</Button>
      </>,
    );
    expect(screen.getByRole("button", { name: "Sign in" })).toHaveClass("min-h-14", "rounded-tile");
    expect(screen.getByRole("button", { name: "Go" })).not.toHaveClass("min-h-14");
  });
  it("Input works with Bangla labels", () => {
    render(<Input label="মোবাইল নম্বর" lang="bn" />);
    expect(screen.getByLabelText("মোবাইল নম্বর")).toBeInTheDocument();
  });
  it("Select is a labelled native select", async () => {
    const { container } = render(
      <Select
        label="Sort by"
        options={[
          { value: "price", label: "Price" },
          { value: "new", label: "Newest" },
        ]}
      />,
    );
    await userEvent.selectOptions(screen.getByLabelText("Sort by"), "new");
    expect(screen.getByLabelText("Sort by")).toHaveValue("new");
    expect(await axeViolations(container)).toEqual([]);
  });
  it("Checkbox, Radio and Toggle are keyboard operable native inputs", async () => {
    const { container } = render(
      <form>
        <Checkbox label="In stock only" meta="(24)" />
        <Radio name="d" label="Home delivery" />
        <Radio name="d" label="Store pickup" />
        <Toggle label="Email me" />
      </form>,
    );
    const user = userEvent.setup();
    await user.tab();
    expect(screen.getByLabelText(/In stock only/)).toHaveFocus();
    await user.keyboard(" ");
    expect(screen.getByLabelText(/In stock only/)).toBeChecked();
    await user.click(screen.getByLabelText("Store pickup"));
    expect(screen.getByLabelText("Store pickup")).toBeChecked();
    expect(screen.getByRole("switch", { name: "Email me" })).not.toBeChecked();
    expect(await axeViolations(container)).toEqual([]);
  });
  it("QuantityStepper clamps to min/max and supports arrow keys", async () => {
    const onChange = vi.fn();
    const { container } = render(
      <QuantityStepper
        label="Quantity"
        decreaseLabel="Decrease quantity"
        increaseLabel="Increase quantity"
        min={1}
        max={3}
        onChange={onChange}
      />,
    );
    const user = userEvent.setup();
    const dec = screen.getByRole("button", { name: "Decrease quantity" });
    const inc = screen.getByRole("button", { name: "Increase quantity" });
    expect(dec).toBeDisabled();
    await user.click(inc);
    await user.click(inc);
    expect(inc).toBeDisabled();
    const spin = screen.getByRole("spinbutton", { name: "Quantity" });
    expect(spin).toHaveAttribute("aria-valuenow", "3");
    spin.focus();
    await user.keyboard("{ArrowDown}{Home}");
    expect(spin).toHaveAttribute("aria-valuenow", "1");
    expect(onChange).toHaveBeenLastCalledWith(1);
    expect(await axeViolations(container)).toEqual([]);
  });
  it("QuantityStepper with a step starts at min and stays on the step (issue 840)", async () => {
    const { container } = render(
      <QuantityStepper
        label="Quantity in metres"
        decreaseLabel="Decrease quantity"
        increaseLabel="Increase quantity"
        name="quantity"
        min={5}
        step={5}
        max={18}
      />,
    );
    const user = userEvent.setup();
    const spin = screen.getByRole("spinbutton", { name: "Quantity in metres" });
    const inc = screen.getByRole("button", { name: "Increase quantity" });
    expect(spin).toHaveAttribute("aria-valuenow", "5");
    expect(screen.getByRole("button", { name: "Decrease quantity" })).toBeDisabled();
    await user.click(inc);
    expect(spin).toHaveAttribute("aria-valuenow", "10");
    // 18 is the cap, so the last value on the step is 15.
    await user.click(inc);
    expect(spin).toHaveAttribute("aria-valuenow", "15");
    expect(spin).toHaveAttribute("aria-valuemax", "15");
    expect(inc).toBeDisabled();
    spin.focus();
    await user.keyboard("{ArrowDown}");
    expect(container.querySelector('input[name="quantity"]')).toHaveValue("10");
    await user.keyboard("{End}");
    expect(spin).toHaveAttribute("aria-valuenow", "15");
  });
  it("QuantityStepper snaps an off-step value back onto the step", async () => {
    render(
      <QuantityStepper
        label="Quantity in metres"
        decreaseLabel="Decrease quantity"
        increaseLabel="Increase quantity"
        defaultValue={7}
        min={5}
        step={5}
        max={999}
      />,
    );
    const user = userEvent.setup();
    const spin = screen.getByRole("spinbutton", { name: "Quantity in metres" });
    await user.click(screen.getByRole("button", { name: "Increase quantity" }));
    expect(spin).toHaveAttribute("aria-valuenow", "10");
    await user.click(screen.getByRole("button", { name: "Decrease quantity" }));
    expect(spin).toHaveAttribute("aria-valuenow", "5");
  });
  it("QuantityStepper compact size uses 14 px icons and compact dimensions", async () => {
    const { container } = render(
      <QuantityStepper
        label="Quantity"
        decreaseLabel="Decrease quantity"
        increaseLabel="Increase quantity"
        size="compact"
        defaultValue={2}
      />,
    );
    const svgs = container.querySelectorAll("svg");
    expect(svgs).toHaveLength(2);
    expect(svgs[0]).toHaveAttribute("width", "14");
    expect(svgs[1]).toHaveAttribute("width", "14");
    expect(await axeViolations(container)).toEqual([]);
  });
});

describe("Badge and Logo", () => {
  it("Badge variants map to tokens", () => {
    render(<Badge variant="discount">-12%</Badge>);
    expect(screen.getByText("-12%").className).toContain("bg-status-danger");
  });
  it("Logo uses the business name as alt, keeps aspect ratio and picks the dark file", () => {
    const logo = {
      light: { src: "/l.svg", width: 400, height: 100 },
      dark: { src: "/d.svg", width: 400, height: 100 },
    };
    render(<Logo logo={logo} name="Store name" surface="dark" height={40} />);
    const img = screen.getByAltText("Store name");
    expect(img).toHaveAttribute("src", "/d.svg");
    expect(img).toHaveAttribute("width", "160");
    expect(img).toHaveAttribute("height", "40");
  });
});
