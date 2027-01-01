// @vitest-environment jsdom
import "./dom-setup.ts";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { ListEditor } from "../src/components/ui/list-editor.tsx";

function Harness({ start }: { start: string[] }) {
  const [items, setItems] = useState(start);
  return (
    <>
      <ListEditor label="Features" items={items} onChange={setItems} />
      <span data-testid="value">{JSON.stringify(items)}</span>
    </>
  );
}

const row = (n: number) => screen.getByRole("textbox", { name: `Features: Row ${n}` });
const value = () => JSON.parse(screen.getByTestId("value").textContent ?? "[]") as string[];

describe("ListEditor keys", () => {
  it("Enter adds a row below and moves there", async () => {
    render(<Harness start={["4K"]} />);
    await userEvent.click(row(1));
    await userEvent.keyboard("{Enter}");
    expect(value()).toEqual(["4K", ""]);
    expect(row(2)).toHaveFocus();
    await userEvent.keyboard("PoE");
    expect(value()).toEqual(["4K", "PoE"]);
  });

  it("Backspace in an empty row removes it and goes back up", async () => {
    render(<Harness start={["4K", ""]} />);
    await userEvent.click(row(2));
    await userEvent.keyboard("{Backspace}");
    expect(value()).toEqual(["4K"]);
    expect(row(1)).toHaveFocus();
  });

  it("↑ and ↓ move between rows", async () => {
    render(<Harness start={["a", "b", "c"]} />);
    await userEvent.click(row(1));
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    expect(row(3)).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}");
    expect(row(2)).toHaveFocus();
  });

  it("Enter that ends an IME composition adds nothing", () => {
    render(<Harness start={["ক"]} />);
    fireEvent.keyDown(row(1), { key: "Enter", isComposing: true });
    expect(value()).toEqual(["ক"]);
    // Safari: the same Enter with isComposing false and keyCode 229.
    fireEvent.keyDown(row(1), { key: "Enter", keyCode: 229 });
    expect(value()).toEqual(["ক"]);
  });
});

describe("ListEditor read-only", () => {
  it("shows the rows disabled, without add or remove", () => {
    render(<ListEditor label="Features" items={["Night vision"]} onChange={() => {}} disabled />);
    expect(row(1)).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Add|Remove/ })).toBeNull();
  });
});
