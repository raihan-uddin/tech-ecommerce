"use client";

import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";

/** The error codes a state's `errors` map holds (e.g. "required"). */
type ErrorOf<S> = S extends { errors?: infer E }
  ? E extends Record<string, infer V>
    ? V
    : never
  : never;

/**
 * A server-action form that keeps what the shopper typed (issue 1311). React 19 resets a form
 * after a plain `<form action>` runs, so a failed submit wiped every field while the errors
 * stayed. Here the form submits through `onSubmit` (the form `action` still works without
 * JavaScript), and a field's server error is dropped as soon as that field is edited, so an error
 * never describes a value that is no longer there. A second submit while one is on its way is
 * ignored, even a fast double click before React has re-rendered with `pending`.
 *
 *   const f = useKeptForm(action, IDLE);
 *   <form action={f.dispatch} onSubmit={f.onSubmit} onInput={f.onInput}> … f.errors.email …
 */
export function useKeptForm<S extends { status: string }>(
  action: (prev: S, form: FormData) => Promise<S>,
  initial: S,
) {
  const [state, dispatch, pending] = useActionState<S, FormData>(action, initial as Awaited<S>);
  /** Fields edited since the last submit: their server errors are out of date. */
  const [edited, setEdited] = useState<ReadonlySet<string>>(new Set());
  /** Set on submit, before React renders `pending`; cleared once the answer has arrived. */
  const inFlight = useRef(false);
  useEffect(() => {
    if (!pending) inFlight.current = false;
  }, [state, pending]);
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pending || inFlight.current) return;
    inFlight.current = true;
    const form = new FormData(e.currentTarget);
    setEdited(new Set());
    startTransition(() => dispatch(form));
  };
  const onInput = (e: FormEvent<HTMLFormElement>) => {
    const { name } = e.target as { name?: unknown };
    if (typeof name === "string" && name && !edited.has(name)) {
      setEdited(new Set(edited).add(name));
    }
  };
  const all = (state as { errors?: Record<string, unknown> }).errors ?? {};
  const errors = Object.fromEntries(
    Object.entries(all).filter(([field]) => !edited.has(field)),
  ) as Partial<Record<string, ErrorOf<S>>>;
  return { state, dispatch, pending, onSubmit, onInput, errors };
}
