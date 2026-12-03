import { describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { useState } from "react";
import { renderToString } from "react-dom/server";
import { Modal, Drawer } from "./overlays.tsx";
import { Alert, Skeleton, EmptyState } from "./feedback.tsx";
import { ToastProvider, useToast } from "./Toast.tsx";
import { Tooltip } from "./Tooltip.tsx";
import { Button } from "./Button.tsx";
import { axeViolations } from "../test/axe.ts";

function ModalHarness({ drawer = false }: { drawer?: boolean }) {
  const [open, setOpen] = useState(false);
  const Comp = drawer ? Drawer : Modal;
  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      <Comp
        open={open}
        onClose={() => setOpen(false)}
        title="Request this product"
        closeLabel="Close"
        footer={<Button>Send</Button>}
      >
        <input aria-label="Phone" />
      </Comp>
    </>
  );
}

describe.each([
  ["Modal", false],
  ["Drawer", true],
])("%s (dialog pattern)", (_, drawer) => {
  it("moves focus in, traps Tab, closes on Esc, returns focus and locks scroll", async () => {
    const user = userEvent.setup();
    const { baseElement } = render(<ModalHarness drawer={drawer} />);
    const opener = screen.getByRole("button", { name: "Open" });
    await user.click(opener);
    const dialog = screen.getByRole("dialog", { name: "Request this product" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(document.body.style.overflow).toBe("hidden");
    // first focusable = close button
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
    await user.tab();
    expect(screen.getByLabelText("Phone")).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Send" })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus(); // wrapped
    await user.tab({ shift: true });
    expect(screen.getByRole("button", { name: "Send" })).toHaveFocus();
    expect(await axeViolations(baseElement)).toEqual([]);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
    expect(document.body.style.overflow).toBe("");
  });
});

describe("Alert, Skeleton, EmptyState", () => {
  it("Alert is silent when static and announced when live", () => {
    const { rerender } = render(<Alert variant="info">Returning customer?</Alert>);
    expect(screen.queryByRole("status")).toBeNull();
    rerender(
      <Alert variant="error" live>
        Payment failed
      </Alert>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Payment failed");
    rerender(
      <Alert variant="success" live>
        Saved
      </Alert>,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Saved");
  });
  it("Skeleton is hidden and EmptyState renders on the server", () => {
    const { container } = render(<Skeleton className="h-4 w-20" />);
    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
    const html = renderToString(<EmptyState title="আপনার কার্ট খালি" description="Add products" />);
    expect(html).toContain("আপনার কার্ট খালি");
  });
});

function ToastButton({ variant }: { variant: "success" | "error" }) {
  const toast = useToast();
  return (
    <button onClick={() => toast({ variant, message: `${variant} message`, duration: 1000 })}>
      {variant}
    </button>
  );
}

describe("Toast", () => {
  it("announces politely, errors assertively; success auto-dismisses, errors stay", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(
      <ToastProvider regionLabel="Notifications" closeLabel="Dismiss">
        <ToastButton variant="success" />
        <ToastButton variant="error" />
      </ToastProvider>,
    );
    await user.click(screen.getByRole("button", { name: "success" }));
    await user.click(screen.getByRole("button", { name: "error" }));
    const region = screen.getByRole("region", { name: "Notifications" });
    expect(region.querySelector('[aria-live="polite"]')).toHaveTextContent("success message");
    expect(region.querySelector('[aria-live="assertive"]')).toHaveTextContent("error message");
    act(() => vi.advanceTimersByTime(1500));
    expect(screen.queryByText("success message")).toBeNull();
    expect(screen.getByText("error message")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText("error message")).toBeNull();
    vi.useRealTimers();
  });
});

describe("Tooltip", () => {
  it("shows on focus with aria-describedby and hides on Esc", async () => {
    const user = userEvent.setup();
    render(<Tooltip content="EMI from ৳354/month">{(p) => <button {...p}>EMI</button>}</Tooltip>);
    await user.tab();
    const btn = screen.getByRole("button", { name: "EMI" });
    expect(btn).toHaveAccessibleDescription("EMI from ৳354/month");
    await user.keyboard("{Escape}");
    expect(screen.getByRole("tooltip", { hidden: true })).not.toBeVisible();
  });
});
