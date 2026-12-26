// Every text of ours in the CMS admin is written in the admin's two languages (issue 1804): labels
// and helps as the object Payload takes, messages through `say`. Words: docs/l10n/glossary.md.
// test/cms-admin-text.test.ts fails for a text without Bangla.

/** `bn-BD` is Payload's code for Bangla. */
export type AdminText = { en: string; "bn-BD": string };

export const bilingual = (en: string, bn: string): AdminText => ({ en, "bn-BD": bn });

/** The text in the language the staff member uses the CMS in; English when that is not known. */
export function say(
  req: { i18n?: { language?: string } } | null | undefined,
  text: AdminText,
): string {
  return req?.i18n?.language === "bn-BD" ? text["bn-BD"] : text.en;
}
