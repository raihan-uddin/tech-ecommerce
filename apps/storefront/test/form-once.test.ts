import { describe, expect, it } from "vitest";
import { FORM_ONCE_SCRIPT, ONCE_FIELD } from "../src/lib/form-once.ts";
import { onceId } from "../src/lib/once.ts";

// The inline script of issue 1832 on a stand-in window: which sends of a form carry an id. The
// real taps are in e2e/tests/add-once.spec.ts.
function page() {
  const listeners: Record<string, (e: object) => void> = {};
  new Function("window", FORM_ONCE_SCRIPT)({
    addEventListener: (type: string, l: (e: object) => void) => (listeners[type] = l),
  });
  const target = { hasAttribute: () => true };
  return {
    show: (persisted: boolean) => listeners.pageshow!({ persisted }),
    /** The id that is sent, or null. React: it takes the submit, then reads the form. */
    send: ({ react = false, form = target } = {}) => {
      const submit = { target: form, defaultPrevented: false };
      listeners.submit!(submit);
      if (react) submit.defaultPrevented = true;
      const formData = new FormData();
      listeners.formdata!({ target: form, formData });
      return formData.get(ONCE_FIELD);
    },
    read: () => {
      const formData = new FormData();
      listeners.formdata!({ target, formData });
      return formData.get(ONCE_FIELD);
    },
  };
}

describe("the id of a form the browser sends itself", () => {
  it("is the same for two sends of one page view, and one the server accepts", () => {
    const { send } = page();
    const id = send();
    expect(onceId(id)).toBe(id);
    expect(send()).toBe(id);
  });

  it("is another for every visitor of the same HTML, and each time the page is shown", () => {
    const { send, show } = page();
    const first = send();
    expect(page().send()).not.toBe(first);
    show(false); // the end of the first load, which can come between two taps
    expect(send()).toBe(first);
    show(true); // back or forward, the page kept by the browser
    expect(send({ react: true })).toBeNull();
    const again = send();
    expect(onceId(again)).toBe(again);
    expect(again).not.toBe(first);
  });

  it("is also given to the next send, which React answers, once the browser has sent one", () => {
    const { send, read } = page();
    expect(send({ react: true })).toBeNull();
    const id = send();
    expect(send({ react: true, form: { hasAttribute: () => false } })).toBeNull();
    expect(send({ react: true })).toBe(id);
    // The loading was stopped: from here on every press is meant.
    expect(send({ react: true })).toBeNull();
    expect(send()).toBe(id);
    expect(read()).toBeNull();
  });

  it("is left out when React answers, for other forms, and when a script only reads the form", () => {
    const { send, read } = page();
    expect(send({ react: true })).toBeNull();
    expect(send({ form: { hasAttribute: () => false } })).toBeNull();
    send();
    expect(read()).toBeNull();
  });
});
