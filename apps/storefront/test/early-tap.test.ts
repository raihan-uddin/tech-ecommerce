import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answered, EARLY_TAP_SCRIPT, takeEarlyTap } from "../src/lib/early-tap.ts";

// The inline script of issue 1827 on a stand-in window (no DOM in these tests): real taps and
// choices are in e2e/tests/early-taps.spec.ts.
type Listener = (e: { target: unknown }) => void;
const listeners: Record<string, Listener> = {};
const win: { __early?: unknown; addEventListener: (type: string, l: Listener) => void } = {
  addEventListener: (type, l) => void (listeners[type] = l),
};
const form = (early: string | null) => ({ getAttribute: () => early, requestSubmit: vi.fn() });

describe("taps before React is ready", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", win);
    win.__early = null;
    new Function("window", EARLY_TAP_SCRIPT)(win);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("submits a changed select or checkbox that React did not answer", () => {
    for (const field of [{ tagName: "SELECT" }, { tagName: "INPUT", type: "checkbox" }]) {
      const f = form("submit");
      listeners.change!({ target: { ...field, form: f } });
      vi.runAllTimers();
      expect(f.requestSubmit).toHaveBeenCalledTimes(1);
    }
  });

  it("leaves a change alone that React answered, other fields and other forms", () => {
    const f = form("submit");
    listeners.change!({ target: { tagName: "SELECT", form: f } });
    answered();
    listeners.change!({ target: { tagName: "INPUT", type: "range", form: f } });
    const other = form(null);
    listeners.change!({ target: { tagName: "SELECT", form: other } });
    listeners.change!({ target: { tagName: "SELECT", form: null } });
    vi.runAllTimers();
    expect(f.requestSubmit).not.toHaveBeenCalled();
    expect(other.requestSubmit).not.toHaveBeenCalled();
  });

  it("leaves a form alone once React has answered it", () => {
    let early: string | null = "submit";
    const f = {
      getAttribute: () => early,
      removeAttribute: () => (early = null),
      requestSubmit: vi.fn(),
    };
    answered(f as unknown as HTMLFormElement);
    listeners.change!({ target: { tagName: "INPUT", type: "checkbox", form: f } });
    vi.runAllTimers();
    expect(f.requestSubmit).not.toHaveBeenCalled();
  });

  it("keeps a tap for ten seconds, counted from the last one", () => {
    const button = { isConnected: true, disabled: false } as HTMLButtonElement;
    const tap = () => listeners.click!({ target: { closest: () => button } });
    tap();
    vi.advanceTimersByTime(9_000);
    tap();
    vi.advanceTimersByTime(9_000);
    expect(takeEarlyTap(button)).toBe(true);
    tap();
    vi.advanceTimersByTime(10_000);
    expect(takeEarlyTap(button)).toBe(false);
  });

  it("keeps the last tap for its own button, once; a click elsewhere drops it", () => {
    const button = { isConnected: true, disabled: false } as HTMLButtonElement;
    listeners.click!({ target: { closest: () => button } });
    expect(takeEarlyTap({ ...button })).toBe(false);
    expect(takeEarlyTap(button)).toBe(true);
    expect(takeEarlyTap(button)).toBe(false);
    listeners.click!({ target: { closest: () => button } });
    listeners.click!({ target: { closest: () => null } });
    expect(takeEarlyTap(button)).toBe(false);
  });

  it("drops a tap when the page is left, or its button is gone or disabled", () => {
    const button = { isConnected: true, disabled: false } as HTMLButtonElement;
    listeners.click!({ target: { closest: () => button } });
    listeners.pagehide!({ target: null });
    expect(takeEarlyTap(button)).toBe(false);
    for (const state of [{ isConnected: false }, { disabled: true }]) {
      const el = { isConnected: true, disabled: false, ...state } as HTMLButtonElement;
      listeners.click!({ target: { closest: () => el } });
      expect(takeEarlyTap(el)).toBe(false);
      expect(win.__early).toBeNull();
    }
  });
});
