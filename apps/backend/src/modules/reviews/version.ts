/**
 * The version of a review or question staff read (issue 427): its `updated_at`, which every list
 * and answer carries. They send it back as `expected_version`.
 */
export const versionOf = (row: { updated_at: Date | string }) =>
  new Date(row.updated_at).toISOString();

/** Refused: it is not as the staff member read it any more. */
export const REVIEW_CHANGED_MESSAGE = "This was changed meanwhile. Load it again.";
