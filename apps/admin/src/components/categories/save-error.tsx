import { Alert } from "@technova/ui";
import { ApiError } from "../../lib/api-state.ts";
import { CATEGORIES } from "../../lib/messages.ts";

const T = CATEGORIES.errors;

/** Why a change was not saved, in the screen's words. `changed`: the API's code of "meanwhile". */
export function errorText(error: unknown): string {
  if (!(error instanceof ApiError)) return T.error;
  if (error.state === "conflict") {
    if (error.code === "category_tree_changed") return T.tree;
    if (error.code === "category_filters_changed") return T.filters;
    return T.busy;
  }
  if (error.state === "forbidden") return T.forbidden;
  if (error.state === "unavailable") return T.unavailable;
  return T.error;
}

export function SaveError({ error }: { error: unknown }) {
  // The page is already leaving for the sign-in page.
  if (!error || (error instanceof ApiError && error.state === "session")) return null;
  const changed = error instanceof ApiError && error.state === "conflict";
  return (
    <Alert variant={changed ? "warning" : "error"} live>
      {errorText(error)}
    </Alert>
  );
}
