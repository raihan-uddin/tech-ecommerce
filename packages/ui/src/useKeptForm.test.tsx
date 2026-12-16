import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useKeptForm } from "./useKeptForm.ts";

// Issue 1311: the form keeps what was typed after a failed submit, a field's error goes once it
// is edited, and a fast double submit is sent once.
type State = { status: "idle" | "invalid" | "sent"; errors?: Record<string, "required"> };

function setup() {
  let answer!: (s: State) => void;
  const action = vi.fn<(prev: State, form: FormData) => Promise<State>>(
    () => new Promise<State>((resolve) => (answer = resolve)),
  );
  function Form() {
    const f = useKeptForm<State>(action, { status: "idle" });
    return (
      <form aria-label="f" action={f.dispatch} onSubmit={f.onSubmit} onInput={f.onInput}>
        <input aria-label="name" name="name" />
        <input aria-label="email" name="email" />
        <p>{f.state.status}</p>
        {f.errors.name ? <p role="alert">name {f.errors.name}</p> : null}
        <button type="submit">Send</button>
      </form>
    );
  }
  render(<Form />);
  return { action, answer: (s: State) => act(async () => answer(s)) };
}

describe("useKeptForm", () => {
  it("sends a fast double submit once, and the next one after the answer", async () => {
    const { action, answer } = setup();
    const form = screen.getByRole("form", { name: "f" });
    act(() => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });
    expect(action).toHaveBeenCalledTimes(1);
    await answer({ status: "invalid", errors: { name: "required" } });
    expect(screen.getByText("invalid")).toBeTruthy();
    act(() => {
      fireEvent.submit(form);
    });
    expect(action).toHaveBeenCalledTimes(2);
    // Settled, so no action is left running into the next test (React entangles them).
    await answer({ status: "sent" });
  });

  it("keeps the typed values after a failed submit; the error goes once its field is edited", async () => {
    const { action, answer } = setup();
    const email = screen.getByLabelText("email") as HTMLInputElement;
    fireEvent.input(email, { target: { value: "rahim@example.com" } });
    act(() => {
      fireEvent.submit(screen.getByRole("form", { name: "f" }));
    });
    expect(action).toHaveBeenCalledTimes(1);
    await answer({ status: "invalid", errors: { name: "required" } });
    expect(email.value).toBe("rahim@example.com");
    expect(screen.getByRole("alert").textContent).toBe("name required");
    // Editing another field leaves the error; editing the field itself drops it.
    fireEvent.input(email, { target: { value: "rahim@example.co" } });
    expect(screen.queryByRole("alert")).not.toBeNull();
    fireEvent.input(screen.getByLabelText("name"), { target: { value: "R" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
