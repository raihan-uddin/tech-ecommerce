// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PaymentReturn } from "../src/components/checkout/PaymentReturn.tsx";
import type { ConfirmPaymentState } from "../src/lib/actions/checkout.ts";
import en from "../messages/en.json" with { type: "json" };
import bn from "../messages/bn.json" with { type: "json" };

// The page a payment gateway sends the shopper back to (issue 2268): bKash can take the money and
// only say so half a minute later, so the page asks again by itself before it shows the button.

const confirmPayment = vi.hoisted(() =>
  vi.fn<(locale: string, paying?: string) => Promise<ConfirmPaymentState>>(),
);
vi.mock("../src/lib/actions/checkout.ts", () => ({
  confirmPayment,
  cancelPayment: async () => ({ status: "idle" }),
  leavePaidCart: async () => undefined,
}));

const {
  payUnsure,
  payPending,
  payChecking,
  payCheckingLong,
  payCheckAgain,
  payReceived,
  payReplaced,
} = en.checkout;
let root: Root;
const text = () => document.body.textContent;
const button = () =>
  [...document.querySelectorAll("button")].find((b) => b.textContent === payCheckAgain);
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const open = () =>
  act(async () => {
    root.render(
      createElement(NextIntlClientProvider, {
        locale: "en",
        messages: { checkout: en.checkout },
        children: createElement(PaymentReturn, { locale: "en", phone: "01700-000000" }),
      }),
    );
  });
const answers = (...list: ConfirmPaymentState["status"][]) => {
  for (const status of list) confirmPayment.mockResolvedValueOnce({ status });
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  confirmPayment.mockReset();
  document.body.innerHTML = "<div></div>";
  root = createRoot(document.body.firstElementChild!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the payment return page asks again by itself (issue 2268)", () => {
  it("unsure, then paid: the shopper presses nothing, and reads not to pay again meanwhile", async () => {
    // "pending" in between: the gateway answered just after the check had failed.
    answers("unsure", "unsure", "pending", "unsure", "received");
    await open();
    for (const ms of [5000, 5000, 3000, 5000]) {
      // Plain text while it asks: the warning comes only when the page stops (issue 2270).
      expect(text()).toContain(payCheckingLong);
      expect(text()).not.toContain(payUnsure);
      // Screen readers may hold back text inside a busy section.
      expect(document.querySelector('[aria-busy="true"]')).toBeNull();
      expect(button()).toBeUndefined();
      await wait(ms);
    }
    expect(text()).toContain(payReceived);
    expect(text()).not.toContain(payUnsure);
    await wait(60_000);
    expect(confirmPayment).toHaveBeenCalledTimes(5);
  });

  it("still unsure after 40 seconds: it stops and shows the button, which asks again", async () => {
    confirmPayment.mockResolvedValue({ status: "unsure" });
    await open();
    await wait(39_000);
    expect(button()).toBeUndefined();
    await wait(1000);
    expect(button()).toBeDefined();
    expect(text()).toContain(payUnsure);
    expect(text()).toContain("01700-000000");
    expect(text()).not.toContain(payChecking);
    expect(text()).not.toContain(payCheckingLong);
    const asked = confirmPayment.mock.calls.length;
    expect(asked).toBe(9);
    await wait(60_000);
    expect(confirmPayment).toHaveBeenCalledTimes(asked);

    await act(async () => button()!.click());
    expect(confirmPayment).toHaveBeenCalledTimes(asked + 1);
    expect(text()).toContain(payCheckingLong);
    expect(text()).not.toContain(payUnsure);
    expect(button()).toBeUndefined();
  });

  it("slow answers count: no new question after the 40 seconds", async () => {
    confirmPayment.mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 12_000));
      return { status: "unsure" };
    });
    await open();
    await wait(46_000); // 12, 17-29, 34-46
    expect(button()).toBeDefined();
    expect(confirmPayment).toHaveBeenCalledTimes(3);
  });

  it("not paid yet: three questions as before, without the warning", async () => {
    confirmPayment.mockResolvedValue({ status: "pending" });
    await open();
    await wait(5999);
    expect(button()).toBeUndefined();
    expect(text()).not.toContain(payUnsure);
    await wait(1);
    expect(button()).toBeDefined();
    expect(text()).toContain(payPending);
    expect(confirmPayment).toHaveBeenCalledTimes(3);
  });

  it("the shop itself does not answer: the button at once, and the warning stays", async () => {
    answers("unsure");
    confirmPayment.mockRejectedValueOnce(new Error("offline"));
    await open();
    await wait(5000);
    expect(button()).toBeDefined();
    expect(text()).toContain(payUnsure);
  });

  it("before any answer the page already says not to pay again (issue 2270)", async () => {
    confirmPayment.mockReturnValue(new Promise(() => undefined));
    await open();
    expect(text()).toContain(payChecking);
    expect(payChecking).toMatch(/do not pay again/i);
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it("asked too often: it stops at once, the button gives no new round of questions (issue 2270)", async () => {
    confirmPayment.mockResolvedValue({ status: "unsure", limited: true });
    await open();
    expect(button()).toBeDefined();
    expect(text()).toContain(payUnsure);
    await act(async () => button()!.click());
    await wait(60_000);
    expect(confirmPayment).toHaveBeenCalledTimes(2);
    expect(button()).toBeDefined();
  });

  it("asks about the payment it opened for, after the button too, and stops when it was replaced (issue 2270)", async () => {
    confirmPayment.mockResolvedValue({ status: "pending", payment: "payses_1" });
    await open();
    await wait(6000);
    await act(async () => button()!.click());
    expect(confirmPayment.mock.calls.map(([, paying]) => paying)).toEqual([
      undefined,
      "payses_1",
      "payses_1",
      "payses_1",
    ]);
    confirmPayment.mockResolvedValue({ status: "replaced" });
    await wait(60_000);
    expect(confirmPayment).toHaveBeenCalledTimes(5);
    expect(text()).toContain(payReplaced);
    // They may have paid in this tab before the newer payment was started.
    expect(payReplaced).toMatch(/If money was taken, do not pay again\.$/);
    expect(bn.checkout.payReplaced).toMatch(/টাকা কেটে থাকলে আবার পেমেন্ট করবেন না।$/);
    expect(button()).toBeUndefined();
    expect(document.querySelector('a[href="/cart"]')).not.toBeNull();
  });

  it("the shopper leaves the page: it asks no more and leaves the next page's address alone", async () => {
    confirmPayment.mockResolvedValue({ status: "unsure" });
    await open();
    await act(async () => root.render(null));
    window.history.replaceState(null, "", "/search?q=camera");
    await wait(60_000);
    expect(confirmPayment).toHaveBeenCalledTimes(1);
    expect(window.location.search).toBe("?q=camera");
    window.history.replaceState(null, "", "/");
  });
});
