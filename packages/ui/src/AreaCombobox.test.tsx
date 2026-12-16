import { describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import { AreaCombobox } from "./AreaCombobox.tsx";
import type { AreaChoice } from "./areaMatch.ts";
import { axeViolations } from "../test/axe.ts";

// Issue 1297: the searchable upazila / thana field.
const en: AreaChoice[] = [
  { value: "Kotwali Model", label: "Kotwali Model", alt: "কোতোয়ালী মডেল" },
  { value: "Barishal Sadar (Kotwali)", label: "Barishal Sadar (Kotwali)", alt: "বরিশাল সদর" },
  { value: "Mehendiganj", label: "Mehendiganj", alt: "মেহেন্দিগঞ্জ" },
  { value: "Muladi", label: "Muladi", alt: "মুলাদী" },
];
const bn: AreaChoice[] = en.map((o) => ({ value: o.value, label: o.alt!, alt: o.value }));

function Field({
  options = en,
  initial = "",
  onChange,
  onSubmit,
}: {
  options?: AreaChoice[];
  initial?: string;
  onChange?: (v: string) => void;
  onSubmit?: () => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit?.();
      }}
    >
      <AreaCombobox
        label="Upazila / Thana"
        name="address.area"
        required
        options={options}
        value={value}
        onChange={(v) => {
          setValue(v);
          onChange?.(v);
        }}
        labels={{
          use: (t) => `Use “${t}” as my area`,
          results: (n) => `${n} areas found`,
          clear: "Clear upazila / thana",
        }}
      />
      <button type="submit">Place order</button>
      <button type="button" onClick={() => setValue("")}>
        New district
      </button>
    </form>
  );
}

const field = () => screen.getByRole("combobox", { name: "Upazila / Thana" });
const submitted = (c: HTMLElement) => new FormData(c.querySelector("form")!).get("address.area");

describe("AreaCombobox", () => {
  it("is a combobox that controls a listbox, closed at first", () => {
    render(<Field />);
    const input = field();
    expect(input).toHaveAttribute("aria-expanded", "false");
    expect(input).toHaveAttribute("aria-autocomplete", "list");
    const list = document.getElementById(input.getAttribute("aria-controls")!);
    expect(list).toHaveAttribute("role", "listbox");
    expect(list).not.toBeVisible();
    expect(input).toBeRequired();
  });

  it("filters while typing, announces the count and moves with the arrow keys", async () => {
    const user = userEvent.setup();
    const { container } = render(<Field />);
    await user.type(field(), "kot");
    expect(field()).toHaveAttribute("aria-expanded", "true");
    const options = screen.getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([
      "Kotwali Model",
      "Barishal Sadar (Kotwali)",
      "Use “kot” as my area",
    ]);
    expect(screen.getByRole("status")).toHaveTextContent("2 areas found");
    expect(field()).toHaveAttribute("aria-activedescendant", options[0]!.id);
    await user.keyboard("{ArrowDown}");
    expect(field()).toHaveAttribute("aria-activedescendant", options[1]!.id);
    await user.keyboard("{ArrowUp}{ArrowUp}");
    expect(field()).toHaveAttribute("aria-activedescendant", options[0]!.id);
    expect(await axeViolations(container)).toEqual([]);
    await user.keyboard("{ArrowDown}{Enter}");
    expect(field()).toHaveValue("Barishal Sadar (Kotwali)");
    expect(field()).toHaveAttribute("aria-expanded", "false");
    expect(submitted(container)).toBe("Barishal Sadar (Kotwali)");
  });

  it("matches the Bangla name on an English page and the reverse", async () => {
    const user = userEvent.setup();
    render(<Field />);
    await user.type(field(), "মুলা");
    expect(screen.getAllByRole("option")[0]).toHaveTextContent("Muladi");
  });

  it("closes on Escape and on Tab", async () => {
    const user = userEvent.setup();
    render(<Field />);
    await user.click(field());
    expect(field()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByRole("option")).toHaveLength(4);
    await user.keyboard("{Escape}");
    expect(field()).toHaveAttribute("aria-expanded", "false");
    await user.keyboard("{ArrowDown}");
    expect(field()).toHaveAttribute("aria-expanded", "true");
    await user.tab();
    expect(field()).not.toHaveFocus();
    expect(field()).toHaveAttribute("aria-expanded", "false");
  });

  it("selects the listed area typed in full when the field is left", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { container } = render(<Field options={bn} onChange={onChange} />);
    await user.type(field(), "muladi");
    // Still the typed text under the cursor on a Bangla page.
    expect(field()).toHaveValue("muladi");
    await user.tab();
    expect(onChange).toHaveBeenLastCalledWith("Muladi");
    expect(field()).toHaveValue("মুলাদী");
    expect(field()).not.toHaveAttribute("name");
    expect(submitted(container)).toBe("Muladi");
  });

  it("selects the listed area typed in full on Enter without sending the form", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const { container } = render(<Field options={bn} onSubmit={onSubmit} />);
    await user.type(field(), "মুলাদি{Enter}");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(field()).toHaveValue("মুলাদী");
    expect(submitted(container)).toBe("Muladi");
    // A second Enter sends it.
    await user.keyboard("{Enter}");
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("keeps a name that is not on the list as typed", async () => {
    const user = userEvent.setup();
    const { container } = render(<Field />);
    await user.type(field(), "Char Kawa");
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent("0 areas found");
    await user.click(screen.getByRole("option", { name: "Use “Char Kawa” as my area" }));
    expect(field()).toHaveValue("Char Kawa");
    expect(field()).toHaveAttribute("name", "address.area");
    expect(submitted(container)).toBe("Char Kawa");
  });

  it("replaces typed text with a listed area: clear, then pick", async () => {
    const user = userEvent.setup();
    const { container } = render(<Field initial="Char Kawa" />);
    expect(field()).toHaveValue("Char Kawa");
    await user.click(screen.getByRole("button", { name: "Clear upazila / thana" }));
    expect(field()).toHaveValue("");
    expect(field()).toHaveFocus();
    expect(field()).toHaveAttribute("aria-expanded", "true");
    await user.click(screen.getByRole("option", { name: "Mehendiganj" }));
    expect(submitted(container)).toBe("Mehendiganj");
    // Editing a chosen area filters again.
    await user.type(field(), "{Backspace}");
    expect(field()).toHaveValue("Mehendigan");
    expect(screen.getAllByRole("option")[0]).toHaveTextContent("Mehendiganj");
  });

  it("marks the chosen option when the list opens again", async () => {
    const user = userEvent.setup();
    render(<Field initial="Muladi" />);
    await user.click(field());
    const chosen = screen.getByRole("option", { name: "Muladi" });
    expect(chosen).toHaveAttribute("aria-selected", "true");
    expect(field()).toHaveAttribute("aria-activedescendant", chosen.id);
    expect(within(screen.getByRole("listbox")).getAllByRole("option")).toHaveLength(4);
  });

  it("shows a value set from outside while typing (a new district clears it)", async () => {
    const user = userEvent.setup();
    render(<Field />);
    await user.type(field(), "mir");
    // No blur: the parent clears the value while the field still has the focus.
    fireEvent.click(screen.getByRole("button", { name: "New district" }));
    expect(field()).toHaveValue("");
    expect(field()).toHaveFocus();
  });

  it("is a plain named text field without a list (and in the server HTML)", () => {
    render(<Field options={[]} initial="Tongi" />);
    const input = screen.getByLabelText("Upazila / Thana");
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(input).toHaveAttribute("name", "address.area");
    expect(input).toHaveAttribute("autocomplete", "address-level3");
    const html = renderToString(<Field options={[]} />);
    expect(html).toContain('name="address.area"');
    expect(html).not.toContain("listbox");
  });
});
