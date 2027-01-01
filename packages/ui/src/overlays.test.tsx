import { describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { useState } from "react";
import { hydrateRoot } from "react-dom/client";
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

describe("Modal sizes", () => {
  it("lg is the 560 px form dialog with the larger title; md stays as it was", () => {
    const view = (size?: "lg") =>
      render(
        <Modal
          open
          onClose={() => {}}
          title="Request"
          closeLabel="Close"
          {...(size ? { size } : {})}
        >
          <input aria-label="Phone" />
        </Modal>,
      );
    const large = view("lg");
    expect(screen.getByRole("dialog")).toHaveClass("md:max-w-140", "md:rounded-3xl");
    expect(screen.getByRole("heading", { name: "Request" })).toHaveClass("text-hero-sm");
    large.unmount();
    view();
    expect(screen.getByRole("dialog")).toHaveClass("md:max-w-120", "md:rounded-modal");
    expect(screen.getByRole("heading", { name: "Request" })).toHaveClass("text-h3");
  });
});

describe("Modal fullscreen (issue 1035)", () => {
  it("fills the screen below md with no sheet corners or height cap; md and up keep theirs", () => {
    const view = (fullscreen: boolean) =>
      render(
        <Modal open onClose={() => {}} title="Photo" closeLabel="Close" fullscreen={fullscreen}>
          <img alt="" />
        </Modal>,
      );
    const full = view(true);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveClass("max-md:h-full", "max-md:p-0", "md:max-h-9/10", "md:rounded-modal");
    expect(dialog).not.toHaveClass("rounded-t-modal");
    expect(dialog).not.toHaveClass("max-h-9/10");
    expect(dialog.className).toContain("safe-area-inset-bottom");
    // Issue 1038: from md up the content may shrink to the card instead of the card scrolling.
    expect(full.baseElement.querySelector("img")!.parentElement).toHaveClass("md:min-h-0");
    full.unmount();
    view(false);
    expect(screen.getByRole("dialog")).toHaveClass("max-h-9/10", "rounded-t-modal");
    expect(screen.getByRole("dialog")).not.toHaveClass("max-md:h-full");
  });
});

describe("Modal with its title in the content (Quick view F-11)", () => {
  it("passes the title id to the content, which names the dialog", () => {
    render(
      <Modal
        open
        onClose={() => {}}
        title="Camera"
        closeLabel="Close"
        header={() => <button aria-label="Close">x</button>}
      >
        {(titleId) => <h2 id={titleId}>Camera</h2>}
      </Modal>,
    );
    const dialog = screen.getByRole("dialog", { name: "Camera" });
    expect(dialog).toContainElement(screen.getByRole("heading", { name: "Camera" }));
    // The header is only the close button: one heading, no title row.
    expect(screen.getAllByRole("heading")).toHaveLength(1);
  });
});

describe("Drawer header (F-15 252:45155)", () => {
  it("72 px bar with the 24 px title and a named close button that is focused and closes", async () => {
    const user = userEvent.setup();
    render(<ModalHarness drawer />);
    await user.click(screen.getByRole("button", { name: "Open" }));
    const dialog = screen.getByRole("dialog", { name: "Request this product" });
    expect(dialog).toHaveClass("max-w-110");
    const title = screen.getByRole("heading", { level: 2, name: "Request this product" });
    expect(title).toHaveClass("text-h2");
    expect(title.parentElement?.parentElement).toHaveClass("h-18", "px-6");
    // The close button: named, inside the drawer, focused on open, a 28 px box with a 44 px hit area.
    const close = screen.getByRole("button", { name: "Close" });
    expect(dialog.contains(close)).toBe(true);
    expect(close).toHaveFocus();
    expect(close).toHaveClass("size-7", "tap-target");
    await user.click(close);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("renders an optional banner between the header and body", () => {
    render(
      <Drawer
        open
        onClose={() => {}}
        title="Your cart (1)"
        closeLabel="Close"
        banner={<div data-testid="drawer-banner">Free delivery</div>}
      >
        <p>Items</p>
      </Drawer>,
    );
    const dialog = screen.getByRole("dialog", { name: "Your cart (1)" });
    const banner = screen.getByTestId("drawer-banner");
    expect(dialog.contains(banner)).toBe(true);
    expect(banner.parentElement).toBe(dialog);
  });

  it("the modal keeps its own close button", () => {
    render(
      <Modal open onClose={() => {}} title="Request" closeLabel="Close">
        <input aria-label="Phone" />
      </Modal>,
    );
    expect(screen.getByRole("button", { name: "Close" })).toHaveClass("size-11", "md:size-9");
  });
});

describe.each([
  ["Modal", false],
  ["Drawer", true],
])("%s (dialog pattern)", (_, drawer) => {
  it("open in the server's page: hydrates without an error, then opens with the focus inside", async () => {
    const Comp = drawer ? Drawer : Modal;
    const page = (
      <Comp open onClose={() => {}} title="Order" closeLabel="Close">
        <input aria-label="Phone" />
      </Comp>
    );
    const host = document.createElement("div");
    host.innerHTML = renderToString(page);
    document.body.append(host);
    const errors: unknown[] = [];
    const root = await act(async () =>
      hydrateRoot(host, page, { onRecoverableError: (e) => errors.push(e) }),
    );
    expect(errors).toEqual([]);
    expect(screen.getByRole("dialog", { name: "Order" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
    expect(host).toHaveAttribute("inert");
    await act(async () => root.unmount());
    host.remove();
  });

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

function Nested() {
  const [outer, setOuter] = useState(false);
  const [inner, setInner] = useState(false);
  return (
    <>
      <button onClick={() => setOuter(true)}>Open cart</button>
      <Drawer open={outer} onClose={() => setOuter(false)} title="Cart" closeLabel="Close cart">
        <button onClick={() => setInner(true)}>Remove item</button>
        <Modal
          open={inner}
          onClose={() => setInner(false)}
          title="Remove this item?"
          closeLabel="Close dialog"
        >
          <button>Yes, remove</button>
        </Modal>
      </Drawer>
    </>
  );
}

describe("nested dialogs, portal and inert", () => {
  it("Esc closes only the top dialog; inert and scroll are restored in any order", async () => {
    document.body.style.overflow = "auto";
    const user = userEvent.setup();
    const { container } = render(<Nested />);
    await user.click(screen.getByRole("button", { name: "Open cart" }));
    const cart = screen.getByRole("dialog", { name: "Cart" });
    // portal: the dialog is outside the app container, which is inert
    expect(container.contains(cart)).toBe(false);
    expect(container.closest("[inert]")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Remove item" }));
    const confirm = screen.getByRole("dialog", { name: "Remove this item?" });
    expect(cart.closest("[inert]")).not.toBeNull(); // parent dialog inert while the child is open
    expect(confirm.closest("[inert]")).toBeNull();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Remove this item?" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Cart" })).toBeInTheDocument();
    expect(cart.closest("[inert]")).toBeNull();
    expect(document.body.style.overflow).toBe("hidden");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(container.closest("[inert]")).toBeNull();
    expect(document.body.style.overflow).toBe("auto");
    document.body.style.overflow = "";
  });

  it("Tab pulls focus back into the top dialog when it escaped", async () => {
    const user = userEvent.setup();
    render(<Nested />);
    await user.click(screen.getByRole("button", { name: "Open cart" }));
    (document.activeElement as HTMLElement).blur();
    await user.tab();
    expect(screen.getByRole("dialog", { name: "Cart" }).contains(document.activeElement)).toBe(
      true,
    );
    await user.keyboard("{Escape}");
  });
});

function ToneToasts() {
  const toast = useToast();
  return (
    <>
      <button
        onClick={() => toast({ variant: "success", message: "Plain saved", duration: 60000 })}
      >
        plain
      </button>
      <button
        onClick={() =>
          toast({ variant: "success", tone: "dark", message: "Dark added", duration: 60000 })
        }
      >
        dark
      </button>
      <button onClick={() => toast({ variant: "error", tone: "dark", message: "Dark failed" })}>
        darkError
      </button>
    </>
  );
}

describe("Toast tones (issue 901)", () => {
  it("defaults to the alert style; dark only when asked; an error is never dark", async () => {
    const user = userEvent.setup();
    render(
      <ToastProvider regionLabel="Notifications" closeLabel="Dismiss">
        <ToneToasts />
      </ToastProvider>,
    );
    await user.click(screen.getByRole("button", { name: "plain" }));
    await user.click(screen.getByRole("button", { name: "dark" }));
    await user.click(screen.getByRole("button", { name: "darkError" }));
    const plain = screen.getByText("Plain saved").closest("li")!;
    const dark = screen.getByText("Dark added").closest("li")!;
    const error = screen.getByText("Dark failed").closest("li")!;
    expect(plain).not.toHaveClass("bg-surface-dark");
    expect(plain.querySelector("svg")).not.toBeNull();
    expect(dark).toHaveClass("bg-surface-dark");
    // The dark bar has no status icon: only the close button's icon.
    expect(dark.querySelectorAll("svg")).toHaveLength(1);
    expect(error).not.toHaveClass("bg-surface-dark");
    expect(error.closest("[aria-live]")).toHaveAttribute("aria-live", "assertive");
    expect(error.querySelectorAll("svg").length).toBeGreaterThan(1);
  });
});

function ActionToast() {
  const toast = useToast();
  return (
    <button
      onClick={() =>
        toast({
          variant: "success",
          message: "Added to cart",
          action: <a href="/cart">View cart</a>,
          duration: 1000,
        })
      }
    >
      add
    </button>
  );
}
function PlainToast() {
  const toast = useToast();
  return (
    <button onClick={() => toast({ variant: "info", message: "Saved", duration: 1000 })}>
      save
    </button>
  );
}

describe("Toast timing (WCAG 2.2.1)", () => {
  it("toasts with an action stay; plain toasts pause while hovered", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(
      <ToastProvider regionLabel="Notifications" closeLabel="Dismiss">
        <ActionToast />
        <PlainToast />
      </ToastProvider>,
    );
    await user.click(screen.getByRole("button", { name: "add" }));
    await user.click(screen.getByRole("button", { name: "save" }));
    await user.hover(screen.getByText("Saved"));
    act(() => vi.advanceTimersByTime(3000));
    expect(screen.getByText("Added to cart")).toBeInTheDocument();
    expect(screen.getByText("Saved")).toBeInTheDocument();
    await user.unhover(screen.getByText("Saved"));
    act(() => vi.advanceTimersByTime(1500));
    expect(screen.queryByText("Saved")).toBeNull();
    expect(screen.getByText("Added to cart")).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("Tooltip trigger always has aria-describedby", () => {
    render(<Tooltip content="EMI from ৳354/month">{(p) => <button {...p}>EMI</button>}</Tooltip>);
    expect(screen.getByRole("button", { name: "EMI" })).toHaveAttribute("aria-describedby");
  });
});
