// @vitest-environment jsdom
import "./dom-setup.ts";
import { Modal } from "@technova/ui";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { Combobox, type ComboOption } from "../src/components/ui/combobox.tsx";

const BRANDS: ComboOption[] = [
  { value: "hik", label: "Hikvision" },
  { value: "dah", label: "Dahua" },
  { value: "ezv", label: "EZVIZ" },
];

function Single(props: { disabled?: boolean; loading?: boolean; onCreate?: (q: string) => void }) {
  const [value, setValue] = useState<string | null>(null);
  return (
    <>
      <Combobox label="Brand" options={BRANDS} value={value} onChange={setValue} {...props} />
      <span data-testid="value">{String(value)}</span>
    </>
  );
}

function Multi() {
  const [value, setValue] = useState<string[]>([]);
  return (
    <>
      <Combobox label="Tags" options={BRANDS} multiple value={value} onChange={setValue} />
      <span data-testid="value">{value.join(",")}</span>
    </>
  );
}

const input = (name: string | RegExp = "Brand") => screen.getByRole("combobox", { name });
const value = () => screen.getByTestId("value").textContent;

describe("Combobox", () => {
  it("opens, moves and picks with the keyboard, and Esc closes", async () => {
    render(<Single />);
    await userEvent.click(input());
    expect(input()).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    expect(input()).toHaveAttribute("aria-activedescendant", screen.getAllByRole("option")[1]!.id);
    await userEvent.keyboard("{Enter}");
    expect(value()).toBe("dah");
    expect(input()).toHaveValue("Dahua");
    expect(input()).toHaveAttribute("aria-expanded", "false");

    await userEvent.keyboard("{ArrowDown}");
    expect(input()).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard("{Escape}");
    expect(input()).toHaveAttribute("aria-expanded", "false");
  });

  it("ranks typed matches and says when nothing matches", async () => {
    render(<Single />);
    await userEvent.type(input(), "hkv");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Hikvision"]);
    await userEvent.clear(input());
    await userEvent.type(input(), "zzz");
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(screen.getByRole("status")).toHaveTextContent("Nothing matches.");
  });

  it("multi: picks chips, removes one with its button and the last with Backspace", async () => {
    render(<Multi />);
    await userEvent.click(input(/^Tags/));
    await userEvent.click(screen.getByRole("option", { name: "Hikvision" }));
    await userEvent.click(screen.getByRole("option", { name: "EZVIZ" }));
    expect(value()).toBe("hik,ezv");
    expect(screen.getByRole("option", { name: "Hikvision" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await userEvent.click(screen.getByRole("button", { name: "Remove Hikvision" }));
    expect(value()).toBe("ezv");
    await userEvent.click(input(/^Tags/));
    await userEvent.keyboard("{Backspace}");
    expect(value()).toBe("");
  });

  it("offers Create for text that is not an option", async () => {
    const onCreate = vi.fn();
    render(<Single onCreate={onCreate} />);
    await userEvent.type(input(), "Uniview");
    await userEvent.click(screen.getByRole("option", { name: "Create “Uniview”" }));
    expect(onCreate).toHaveBeenCalledWith("Uniview");
    await userEvent.clear(input());
    await userEvent.type(input(), "dahua");
    expect(screen.queryByRole("option", { name: /Create/ })).toBeNull();
  });

  it("loading: says Searching… and holds Create back until the answer is in", async () => {
    const { rerender } = render(<Single onCreate={() => {}} loading />);
    await userEvent.type(input(), "Uniview");
    expect(screen.getAllByText("Searching…").length).toBeGreaterThan(0);
    expect(screen.queryByRole("option", { name: /Create/ })).toBeNull();
    rerender(<Single onCreate={() => {}} />);
    expect(screen.getByRole("option", { name: "Create “Uniview”" })).toBeTruthy();
    expect(screen.queryByText("Searching…")).toBeNull();
  });

  it("disabled: never opens and picks nothing", async () => {
    render(<Single disabled />);
    expect(input()).toBeDisabled();
    fireEvent.focus(input());
    fireEvent.mouseDown(input().parentElement!);
    expect(input()).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(screen.getAllByRole("option", { hidden: true })[0]!);
    expect(value()).toBe("null");
  });

  it("Enter that ends an IME composition picks nothing", async () => {
    render(<Single />);
    await userEvent.click(input());
    await userEvent.keyboard("{ArrowDown}");
    fireEvent.keyDown(input(), { key: "Enter", isComposing: true });
    fireEvent.keyDown(input(), { key: "Enter", keyCode: 229 });
    expect(value()).toBe("null");
  });

  it("Esc inside a Modal closes the list first, then the Modal", async () => {
    const onClose = vi.fn();
    render(
      <Modal open onClose={onClose} title="Edit" closeLabel="Close">
        <Single />
      </Modal>,
    );
    await userEvent.click(input());
    expect(input()).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard("{Escape}");
    expect(input()).toHaveAttribute("aria-expanded", "false");
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("Combobox searched on the server", () => {
  it("tells what is typed, so the options can follow", async () => {
    const onQuery = vi.fn();
    render(
      <Combobox
        label="Brand"
        options={BRANDS}
        value={null}
        onChange={() => {}}
        onQuery={onQuery}
      />,
    );
    await userEvent.type(input(), "da");
    expect(onQuery).toHaveBeenLastCalledWith("da");
  });
});
