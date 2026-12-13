"use server";

/**
 * The Turnstile site key (issue 34), read at runtime so one image serves staging and
 * production. Public by design (it is in the widget); empty or unset = no widget.
 */
export async function turnstileSiteKey(): Promise<string | null> {
  return process.env.TURNSTILE_SITE_KEY?.trim() || null;
}
