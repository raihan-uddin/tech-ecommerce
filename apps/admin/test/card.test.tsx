// @vitest-environment jsdom
import "./dom-setup.ts";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Card, type CardSave } from "../src/components/ui/card.tsx";

function view(save: CardSave) {
  return (
    <Card title="Price" save={save}>
      <input aria-label="Price" />
    </Card>
  );
}

describe("Card with its own Save", () => {
  it("hides Save until dirty, shows Saving while pending, then says Saved", async () => {
    const onSave = vi.fn();
    const { rerender } = render(view({ dirty: false, pending: false, onSave }));
    const status = screen.getByRole("status");
    expect(status).toBeEmptyDOMElement();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByTestId("unsaved-dot")).toBeNull();

    rerender(view({ dirty: true, pending: false, onSave }));
    expect(screen.getByTestId("unsaved-dot")).toHaveTextContent("Unsaved changes");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledTimes(1);

    rerender(view({ dirty: true, pending: true, onSave }));
    const saving = screen.getByRole("button", { name: "Saving…" });
    // It keeps the focus while saving, and a second press saves nothing.
    expect(saving).toHaveAttribute("aria-disabled", "true");
    expect(saving).toHaveFocus();
    await userEvent.click(saving);
    expect(onSave).toHaveBeenCalledTimes(1);

    rerender(view({ dirty: false, pending: false, saved: true, onSave }));
    expect(screen.queryByRole("button")).toBeNull();
    // The same live region, kept in the page while empty, now says Saved.
    expect(screen.getByRole("status")).toBe(status);
    expect(status).toHaveTextContent("Saved");
    expect(screen.queryByTestId("unsaved-dot")).toBeNull();
  });

  it("does not save on Enter while nothing changed", async () => {
    const onSave = vi.fn();
    render(view({ dirty: false, pending: false, onSave }));
    await userEvent.type(screen.getByRole("textbox", { name: "Price" }), "{Enter}");
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe("Card name", () => {
  it("keeps the card's name while dirty: the dot is beside the heading", () => {
    render(view({ dirty: true, pending: false, onSave: () => {} }));
    expect(screen.getByRole("region", { name: "Price" })).toBeInTheDocument();
  });
});
