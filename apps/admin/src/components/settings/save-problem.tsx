"use client";

import { Alert, Button } from "@technova/ui";
import { ApiError } from "../../lib/api-state.ts";
import { PRODUCT, SCREEN_STATES } from "../../lib/messages.ts";

/**
 * Why a settings card was not saved. "Changed meanwhile" offers Load again, which drops what was
 * typed in the card; any other refusal keeps it for another try.
 */
export function SaveProblem({
  error,
  reload,
}: {
  error: Error | null;
  reload: () => Promise<void>;
}) {
  const state = error instanceof ApiError ? error.state : error ? "error" : null;
  if (state === "conflict") {
    return (
      <Alert
        variant="warning"
        live
        title={SCREEN_STATES.conflict.title}
        action={
          <Button variant="secondary" onClick={() => void reload()}>
            {SCREEN_STATES.conflict.action}
          </Button>
        }
      >
        {SCREEN_STATES.conflict.body}
      </Alert>
    );
  }
  // The page is already leaving for the sign-in page.
  if (!state || state === "session") return null;
  const text = state === "error" ? PRODUCT.saveError : SCREEN_STATES[state];
  return (
    <Alert variant="error" live title={text.title}>
      {text.body}
    </Alert>
  );
}
